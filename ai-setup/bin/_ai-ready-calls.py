#!/usr/bin/env python3
"""Print one line per real `gh pr ready` invocation in the shell command on stdin.

Each line is the word `ready` followed by the invocation's arguments, joined by US (0x1f).
Text that only mentions the command (a quoted argument, a single-quoted or quoted-delimiter
heredoc body, a comment) is not an invocation. Text the shell would execute is: command
substitutions (also inside double quotes and unquoted heredoc bodies), `bash -c` / `eval`
strings, and heredoc bodies fed to a shell on the same line. Wrappers (env, sudo, time,
timeout, xargs, VAR=x ...) are skipped to find the real command. Not a sandbox: variable
expansion and ssh/remote shells are not followed. Used by ai-guard.
"""
import re
import sys

SHELLS = {"bash", "sh", "zsh", "dash", "ksh", "ash"}
WRAP = {"env", "command", "exec", "sudo", "doas", "nohup", "time", "nice", "ionice", "timeout",
        "builtin", "stdbuf", "setsid", "caffeinate", "watch", "xargs", "then", "do", "else",
        "elif", "if", "while", "until", "!", "{", "}"}
FLAG_ARG = {"sudo": {"-u", "-g", "-h", "-p", "-C", "-D", "-R", "-T", "-U"}, "nice": {"-n"},
            "ionice": {"-c", "-n", "-p"}, "timeout": {"-s", "-k"}, "env": {"-u", "-C", "-S"},
            "watch": {"-n", "-d"}, "xargs": {"-I", "-n", "-P", "-L", "-s", "-d", "-E"}}
ASSIGN = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*=")
NUMBER = re.compile(r"^[0-9]+(\.[0-9]+)?[smhd]?$")
SHELL_C = re.compile(r"^-[A-Za-z]*c[A-Za-z]*$")

calls = []


def base(word):
    return word.rsplit("/", 1)[-1]


def skip_wrappers(words):
    i = 0
    while i < len(words):
        w = words[i]
        if ASSIGN.match(w):
            i += 1
        elif base(w) in WRAP:
            name = base(w)
            i += 1
            while i < len(words) and (words[i].startswith("-") or NUMBER.match(words[i]) or ASSIGN.match(words[i])):
                i += 2 if words[i] in FLAG_ARG.get(name, ()) else 1
        else:
            break
    return words[i:]


def gh_ready_args(rest):
    i = 1
    while i < len(rest) and rest[i].startswith("-"):
        i += 2 if rest[i] in ("-R", "--repo") else 1
    if rest[i:i + 2] == ["pr", "ready"]:
        return rest[i + 2:]
    return None


class Parser:
    def __init__(self, text):
        self.s = text
        self.n = len(text)
        self.i = 0
        self.shell_line = False

    def finalize(self, words):
        rest = skip_wrappers(words)
        if not rest:
            return False
        cmd = base(rest[0])
        is_shell = cmd in SHELLS or cmd in ("eval", "source", ".")
        if cmd == "gh":
            args = gh_ready_args(rest)
            if args is not None:
                calls.append(args)
        elif cmd in SHELLS:
            self.shell_line = True
            for k in range(1, len(rest) - 1):
                if SHELL_C.match(rest[k]):
                    Parser(rest[k + 1]).code(None)
                    break
        elif cmd in ("eval", "source", "."):
            self.shell_line = True
            if cmd == "eval":
                Parser(" ".join(rest[1:])).code(None)
        for k, w in enumerate(rest):
            if w in ("-exec", "-execdir", "-ok", "-okdir"):
                is_shell = self.finalize(rest[k + 1:]) or is_shell
                break
        return is_shell

    def heredoc_bodies(self, pending):
        for delim, strip, quoted in pending:
            lines = []
            while self.i < self.n:
                j = self.s.find("\n", self.i)
                end = self.n if j < 0 else j
                line = self.s[self.i:end]
                self.i = end + 1
                if (line.lstrip("\t") if strip else line) == delim:
                    break
                lines.append(line)
            body = Parser("\n".join(lines))
            if self.shell_line:
                body.code(None)
            elif not quoted:
                body.dq(None)

    def dq(self, stop):
        """Double-quote-like text: only expansions run. Returns the literal text."""
        out = []
        while self.i < self.n:
            c = self.s[self.i]
            if c == stop:
                self.i += 1
                return "".join(out)
            if c == "\\" and self.i + 1 < self.n:
                nxt = self.s[self.i + 1]
                if nxt in '$`"\\\n' or nxt == stop:
                    out.append("" if nxt == "\n" else nxt)
                else:
                    out.append(c + nxt)
                self.i += 2
            elif c == "$" and self.s.startswith("$(", self.i):
                self.i += 2
                self.code(")")
            elif c == "$" and self.s.startswith("${", self.i):
                self.i += 2
                self.dq("}")
            elif c == "`":
                self.i += 1
                self.code("`")
            else:
                out.append(c)
                self.i += 1
        return "".join(out)

    def code(self, closer):
        words, buf, quoted = [], None, False
        pending, mode, strip, strings = [], None, False, []
        depth, cases = 0, 0

        def end_word():
            nonlocal buf, quoted, mode, cases
            if buf is None:
                return
            if not words and not quoted and mode is None:
                cases += buf == "case"
                cases -= buf == "esac" and cases > 0
            if mode == "skip":
                mode = None
            elif mode == "here":
                strings.append(buf)
                mode = None
            elif mode == "heredoc":
                pending.append((buf, strip, quoted))
                mode = None
            else:
                words.append(buf)
            buf, quoted = None, False

        def end_cmd():
            nonlocal words, strings
            end_word()
            if words:
                if self.finalize(words):
                    for text in strings:
                        Parser(text).code(None)
            words, strings = [], []

        def add(text):
            nonlocal buf
            buf = (buf or "") + text

        while self.i < self.n:
            c = self.s[self.i]
            nxt = self.s[self.i + 1] if self.i + 1 < self.n else ""
            if c == closer and not (closer == ")" and (depth or cases)):
                end_cmd()
                self.i += 1
                return
            if c == "\n":
                end_cmd()
                self.i += 1
                if pending:
                    self.heredoc_bodies(pending)
                    pending = []
                self.shell_line = False
            elif c in " \t":
                end_word()
                self.i += 1
            elif c == "#" and buf is None:
                while self.i < self.n and self.s[self.i] != "\n":
                    self.i += 1
            elif c == "\\":
                if nxt == "\n":
                    pass
                else:
                    add(nxt)
                    quoted = True
                self.i += 2
            elif c == "'":
                j = self.s.find("'", self.i + 1)
                j = self.n if j < 0 else j
                add(self.s[self.i + 1:j])
                quoted = True
                self.i = j + 1
            elif c == '"':
                self.i += 1
                add(self.dq('"'))
                quoted = True
            elif c == "$" and nxt == "'":
                j = self.i + 2
                while j < self.n and self.s[j] != "'":
                    j += 2 if self.s[j] == "\\" else 1
                add(self.s[self.i + 2:j])
                quoted = True
                self.i = j + 1
            elif c == "$" and nxt == '"':
                self.i += 2
                add(self.dq('"'))
                quoted = True
            elif c == "$" and nxt == "(":
                self.i += 2
                self.code(")")
                add("$()")
            elif c == "$" and nxt == "{":
                self.i += 2
                self.dq("}")
                add("${}")
            elif c == "`":
                self.i += 1
                self.code("`")
                add("``")
            elif c in "<>" and nxt == "(":
                self.i += 2
                self.code(")")
            elif c in "<>" or (c == "&" and nxt == ">"):
                if buf is not None and buf.isdigit() and not quoted:
                    buf = None
                end_word()
                self.i += 1
                if self.s.startswith("<<<", self.i - 1):
                    self.i += 2
                    mode = "here"
                elif self.s.startswith("<<", self.i - 1):
                    self.i += 1
                    strip = self.i < self.n and self.s[self.i] == "-"
                    self.i += strip
                    mode = "heredoc"
                else:
                    while self.i < self.n and self.s[self.i] in "<>&|":
                        self.i += 1
                    mode = "skip"
            elif c in ";&|()":
                end_cmd()
                depth += c == "("
                depth -= c == ")" and depth > 0
                self.i += 1
            else:
                add(c)
                self.i += 1
        end_cmd()


def main():
    Parser(sys.stdin.read()).code(None)
    for args in calls:
        print("\x1f".join(["ready"] + [a.replace("\n", " ") for a in args]))


if __name__ == "__main__":
    main()
