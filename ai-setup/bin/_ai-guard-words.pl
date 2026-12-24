#!/usr/bin/env perl
# _ai-guard-words.pl: the text rules of ai-guard, and the one rule for the name of a settings file.
# --judge: the command on stdin. One line per answer, in the order ai-guard acts on them:
#   gh, sprint        the command has words that the gh gates or the sprint gate must read
#   worktree<TAB>text the bare command, one line without quotes and backslashes, for the worktree gate
#   seg<TAB>text      a piece of the command that the load-gate rule must read
#   deny<TAB>reason   the command shows or copies a settings file, or runs `compose config`
# --secret-names: paths and globs on stdin, NUL separated; prints those that name a settings file, or link to one.
# The last line of either is `end`: without it ai-guard refuses, so an empty or cut script does not allow. Any exit but 0
# refuses too.
use strict; use warnings;
my $mode = @ARGV == 1 ? $ARGV[0] : '';
die "usage: _ai-guard-words.pl --judge | --secret-names\n" unless $mode eq '--judge' || $mode eq '--secret-names';
binmode STDIN; binmode STDOUT;
my $input = do { local $/; <STDIN> } // die "no input\n";

# ---- The name rule. A file whose name starts with .env or ends in it, upper case included, unless the name is listed.
my %template = map { $_ => 1 } qw(.env.example .env.sample .env.template .envrc.md);
# Not a file when a command has it as a bare word: how code names its environment.
my %in_code = map { $_ => 1 } qw(process.env import.meta.env bun.env deno.env);

sub braces {
  my @done; my @todo = (shift);
  while (@todo) {
    my $w = shift @todo;
    if (length $w < 4096 && $w =~ /\A(.*?)(?<!\$)\{([^{}]*,[^{}]*)\}(.*)\z/s) {
      my ($a, $list, $z) = ($1, $2, $3);
      push @todo, map { "$a$_$z" } split /,/, $list, -1;
      return (@done, @todo, '.env') if @todo + @done > 64 && $w =~ /env/i;   # too many to tell: a secret
    } else { push @done, $w }
    last if @done > 64;
  }
  return @done;
}
# glob_hits(glob, name): as the shell matches, a leading dot only by a written dot. No backtracking across `*`.
sub glob_hits {
  my ($glob, $name) = @_;
  return 0 if $name =~ /\A\./ && $glob !~ /\A\./;
  my @part = split /\*+/, $glob, -1;
  my @re;
  for (@part) {
    my $re = '';
    while (/\G(?:(\?)|\[([!^]?)(\]?[^\]]*)\]|(.))/gcs) {
      if (defined $1) { $re .= '.' }
      elsif (defined $3) { my ($not, $set) = ($2, $3); $set =~ s/([\\\[\]^])/\\$1/g; $re .= '[' . ($not ? '^' : '') . "$set]" }
      else { $re .= quotemeta $4 }
    }
    my $ok = eval { push @re, qr/$re/s; 1 };
    return 0 unless $ok;
  }
  my $first = shift @re // return 0;
  return $name =~ /\A$first\z/ ? 1 : 0 unless @re;
  my $last = pop @re;
  pos($name) = 0;
  return 0 unless $name =~ /\G$first/gc;
  for (@re) { return 0 unless $name =~ /\G.*?$_/gcs }
  return $name =~ /\G.*?$last\z/s ? 1 : 0;
}
# secret_name(word, bare): the settings-file name the word holds, or undef. A word may hold one after `:`, `=`, `@`, `,`
# or a bracket (`HEAD:x`, `-d @x`). bare: the word comes from a command, where code names are not files.
sub secret_name {
  my ($word, $bare) = @_;
  return undef unless $word =~ /env|[*?\[\{]/i;
  for my $w (braces($word)) {
    for my $piece (split /[:=\@,()<>]+/, $w) {
      $piece =~ s/\A[-+?]+//; $piece =~ s{[/\}]+\z}{};
      my $b = lc($piece =~ m{([^/]*)\z} ? $1 : $piece);
      next if $template{$b} || ($bare && $in_code{$b} && $b eq lc $piece);
      return $b if $b =~ /\A\.env/ || $b =~ /\.env\z/;
      next unless $b =~ /[*?\[]/;
      return $b if $b =~ /\.env(?:\.?[*?\[]|\z)/ || grep { glob_hits($b, $_) } qw(.env .env.local .env.production);
    }
  }
  return undef;
}

if ($mode eq '--secret-names') {
  for my $path (split /\0/, $input) {
    my ($at, $hops) = ($path, 0);
    while (-l $at && $hops++ < 16) {
      my $to = readlink $at // last;
      $to = ($at =~ m{\A(.*/)} ? $1 : '') . $to unless $to =~ m{\A/};
      $at = $to;
    }
    print "$path\n" if defined secret_name($path, 0) || ($at ne $path && defined secret_name($at, 0));
  }
  print "end\n";
  close STDOUT or die "cannot write the answer\n";
  exit 0;
}
my $command = $input;

# ---- The words the gates read.
# These four only pick what the gates read, so each one matches at least what its gate does.
print "gh\n" if $command =~ /pr["']?[\s\x80-\xff]+["']?(?:ready|create|edit|merge)|markPullRequestReadyForReview/;
(my $bare = $command) =~ tr/\n"'\\/ /d;
print "worktree\t$bare\n" if index($bare, 'worktree') >= 0;
print "sprint\n" if $bare =~ m{sprint|\.ai-setup/+\.state|on[\s\x80-\xff]+[0-9]+[\s\x80-\xff]+--until}i;
/ai-setup|env|exec|vitest|node[-_]options/i and print "seg\t$_\n" for split /[;&|`\n]|\$\(|[<>]\(/, $command;

# ---- The floor: text by line, heredoc bodies included. A rule below can only add refusals to it.
my $shown = "this command would print or copy a settings file. Load it with '. <file>' inside the command that needs it, never display it. To search for the text, escape the dot (\\.env) and name a source folder.";
# Writing a file (redirect target) is not a leak: drop `> file` before matching. A pipeline stays whole; the commands of
# a list are judged on their own, so `rm <secret>; git log | tail` is not taken for a reader of the secret.
# Spaces outside ASCII count as spaces, as they do for grep in a UTF-8 locale.
sub floor {
  (my $text = $command) =~ s/\xc2\xa0|\xe1\x9a\x80|\xe2\x80[\x80-\x8a\xa8\xa9\xaf]|\xe2\x81\x9f|\xe3\x80\x80/ /g;
  $text =~ s/\.env\.(?:example|sample|template(?![A-Za-z0-9_-]))//g;
  $text =~ s/>>?[ \t\r\f\x0b]*[^\s;|&]+//g;
  for my $seg (split /&&|\|\||[;\n]/, $text) {
    return $shown
      if $seg =~ m{(?:^|[/\s"'=])\.env(?:\.[A-Za-z0-9_-]+)?(?:\z|[\s"';|&)])}
        && $seg =~ /(?:^|[;&|\s])(?:cat|head|tail|less|more|bat|grep|rg|awk|sed|cut|sort|strings|xxd|od|base64|diff|scp|curl|nl|open|code)(?:\s|\z)/;
    # It prints the resolved project, every env_file value included.
    return "'compose config' prints every env_file secret. Read the compose YAML files instead, or use 'compose ps' / 'compose ls'."
      if $seg =~ m{(?:^|[\s/])(?:docker\s+compose|docker-compose)(?:\s.*)?\sconfig(?:\s|\z)};
  }
  return undef;
}

# ---- The words. One pass gives a script: a list of pipelines, each a list of simple commands
# {w => words without their quotes, in => files read by `<`, out => files written, doc => heredoc and <<< texts,
# sub => the scripts of $( ), backticks, <( ) and groups in it}.
my $nested = 0;
# split_script(\text, closer): from pos of the text to the closer (`)` or `}`, or '' for the end).
sub split_script {
  my ($s, $closer) = @_;
  die "nested too deeply\n" if ++$nested > 60;
  my (@script, @pipe, @docs, $word, $to, $heredoc);
  my $cmd = {};
  my $add = sub { $word = ($word // '') . $_[0] };
  my $end_word = sub {
    return unless defined $word;
    if ($heredoc) { push @docs, { end => $word, cmd => $cmd, %$heredoc }; $heredoc = undef }
    elsif (defined $to) { push @{ $cmd->{$to} }, $word; $to = undef }
    else { push @{ $cmd->{w} }, $word }
    $word = undef;
  };
  my $end_cmd = sub { $end_word->(); push @pipe, $cmd if %$cmd; $cmd = {}; $to = undef };
  my $end_pipe = sub { $end_cmd->(); push @script, [@pipe] if @pipe; @pipe = () };
  my $inner = sub { my ($c) = @_; push @{ $cmd->{sub} }, split_script($s, $c) };
  my $tick = sub {   # after the opening backtick
    $$s =~ /\G((?:[^`\\]|\\.)*)`?/gcs;
    (my $in = $1) =~ s/\\([`\\\$])/$1/g;
    pos($in) = 0; push @{ $cmd->{sub} }, split_script(\$in, '');
  };
  # $(( )) and (( )): no words and no heredocs in there, only substitutions.
  my $sum = sub {
    my $open = 2;
    while ($open > 0 && (pos($$s) // 0) < length $$s) {
      if ($$s =~ /\G\$\((?!\()/gc) { $inner->(')') }
      elsif ($$s =~ /\G\(/gc) { $open++ }
      elsif ($$s =~ /\G\)/gc) { $open-- }
      else { $$s =~ /\G(?:[^\$()]+|.)/gcs }
    }
  };
  my $dollar = sub {   # at a `$`
    if ($$s =~ /\G\$\(\(/gc) { $sum->(); $add->('$') }
    elsif ($$s =~ /\G\$\(/gc) { $inner->(')'); $add->('$()') }
    else { $$s =~ /\G\$/gc; $add->('$') }
  };
  while ((pos($$s) // 0) < length $$s) {
    if ($$s =~ /\G[ \t\r]+/gc) { $end_word->() }
    elsif ($$s =~ /\G\\\n/gc) { }
    elsif (!defined $word && $$s =~ /\G#[^\n]*/gc) { }
    elsif ($$s =~ /\G\n/gc) {
      $end_word->();
      # The bodies of the heredocs that this line opened.
      for my $doc (@docs) {
        my @body;
        while ((pos($$s) // 0) < length $$s) {
          my $start = pos($$s) // 0;
          $$s =~ /\G([^\n]*)\n?/gc;
          my $line = $1; $line =~ s/\A\t+// if $doc->{tabs};
          last if $line eq $doc->{end};
          if ($closer eq ')' && index($line, "$doc->{end})") == 0) { pos($$s) = $start + index(substr($$s, $start), $doc->{end}) + length $doc->{end}; last }
          push @body, $line;
        }
        my $body = join "\n", @body;
        push @{ $doc->{cmd}{doc} }, $body;
        # An unquoted heredoc runs its substitutions.
        next if $doc->{quoted};
        pos($body) = 0;
        while ($body =~ /\G(?:[^\\\$`]+|\\.)*/gcs && pos($body) < length $body) {
          if ($body =~ /\G\$\((?!\()/gc) { push @{ $doc->{cmd}{sub} }, split_script(\$body, ')') }
          elsif ($body =~ /\G`((?:[^`\\]|\\.)*)`?/gcs) { my $in = $1; pos($in) = 0; push @{ $doc->{cmd}{sub} }, split_script(\$in, '') }
          else { $body =~ /\G./gcs }
        }
      }
      @docs = ();
      $end_pipe->();
    }
    elsif ($$s =~ /\G(?:&&|\|\||;;&|;;|;&|;)/gc) { $end_pipe->() }
    elsif ($$s =~ /\G\|&?/gc) { $end_cmd->() }
    elsif ($$s =~ /\G<<<[ \t]*/gc) { $end_word->(); $to = 'doc' }
    elsif ($$s =~ /\G<<(-?)[ \t]*/gc) {
      my $tabs = $1; $end_word->();
      my $quoted = $$s =~ /\G(?=[^ \t\n;&|()<>]*["'\\])/ ? 1 : 0;
      $heredoc = { tabs => $tabs, quoted => $quoted };
    }
    elsif ($$s =~ /\G([<>])\(/gc) { $inner->(')'); $add->("$1()") }
    elsif ($$s =~ /\G(<>|<&|&>>|&>|>>|>&|>\||<|>)/gc) {
      my $op = $1;
      $word = undef if defined $word && $word =~ /\A\d+\z/;
      $end_word->();
      $to = $op eq '<' || $op eq '<>' ? 'in' : 'out';
    }
    elsif ($$s =~ /\G&/gc) { $end_pipe->() }
    elsif (!defined $word && $$s =~ /\G\(\(/gc) { $sum->() }
    elsif ($$s =~ /\G\(/gc) { $end_word->(); $inner->(')') }
    elsif ($$s =~ /\G\)/gc) { last if $closer eq ')'; $end_pipe->() }
    elsif (!defined $word && !$cmd->{w} && $$s =~ /\G\{(?=[ \t\n])/gc) { $inner->('}') }
    elsif (!defined $word && !$cmd->{w} && $closer eq '}' && $$s =~ /\G\}/gc) { last }
    elsif ($$s =~ /\G\$'((?:[^'\\]|\\.)*)'?/gcs) {
      my $v = $1; my %c = (n => "\n", t => "\t", r => "\r");
      $v =~ s{\\(?:x([0-9A-Fa-f]{1,2})|([0-7]{1,3})|(.))}{defined $1 ? chr hex $1 : defined $2 ? chr(oct($2) & 255) : $c{$3} // $3}ges;
      $add->($v);
    }
    elsif ($$s =~ /\G'([^']*)'?/gc) { $add->($1) }
    elsif ($$s =~ /\G\$?"/gc) {
      $add->('');
      while ((pos($$s) // 0) < length $$s) {
        if ($$s =~ /\G"/gc) { last }
        elsif ($$s =~ /\G\\\n/gc) { }
        elsif ($$s =~ /\G\\([\$`"\\])/gc) { $add->($1) }
        elsif ($$s =~ /\G(?=\$)/gc) { $dollar->() }
        elsif ($$s =~ /\G`/gc) { $tick->(); $add->('$()') }
        else { $$s =~ /\G([^"\\\$`]+|.)/gcs; $add->($1) }
      }
    }
    elsif ($$s =~ /\G(?=\$)/gc) { $dollar->() }
    elsif ($$s =~ /\G`/gc) { $tick->(); $add->('$()') }
    elsif ($$s =~ /\G\\(.)/gcs) { $add->($1) }
    else { $$s =~ /\G([^ \t\r\n;&|()<>'"`\$\\]+|.)/gcs; $add->($1) }
  }
  $end_pipe->();
  $nested--;
  return \@script;
}

# ---- Which files the words name.
my %reader = map { $_ => 1 } qw(cat head tail less more bat grep egrep fgrep rg awk sed cut sort strings xxd od base64 diff scp
  curl nl open code tac cp mv ln rsync tar zip gzip jq yq dd paste split fold rev uniq tr hexdump vim vi nano wget sftp install);
my %git_reader = map { $_ => 1 } qw(show diff add cat-file grep blame archive);
my %copier = map { $_ => 1 } qw(cp mv ln rsync install);
my $shell_re = qr/\A(?:sh|bash|zsh|dash|ksh|fish|su|script|expect|flock)\z/;
my $lang_re = qr/\A(?:python[0-9.]*|node|nodejs|perl|ruby|deno|bun|osascript|php)\z/;
my $wrap_re = qr/\A(?:sudo|env|time|nohup|command|exec|builtin|nice|timeout|stdbuf|setsid|caffeinate|xargs|then|do|else|elif|if|while|until|!|\{)\z/;
sub base { $_[0] =~ m{([^/]*)\z} ? $1 : $_[0] }
# command_at(words): the index of the command word, past assignments, wrappers and their options.
sub command_at {
  my ($w) = @_;
  my $wrapped = 0;
  for my $i (0 .. $#$w) {
    my $x = $w->[$i];
    next if $x =~ /\A[A-Za-z_]\w*\+?=/;
    if (base($x) =~ $wrap_re) { $wrapped = 1; next }
    next if $wrapped && $x =~ /\A(?:-.*|[0-9.]+[smhd]?|\{\})\z/s;
    return $i;
  }
  return -1;
}
# The options of each tool that take the next word.
my %takes = (
  grep => qr/\A(?:-[A-Za-z]*[ABCmdD]|--(?:after-context|before-context|context|max-count|label|exclude|include|exclude-dir|exclude-from|devices|directories|binary-files|group-separator))\z/,
  rg => qr/\A(?:-[A-Za-z]*[ABCmgtTjMErd]|--(?:after-context|before-context|context|max-count|glob|iglob|type|type-not|type-add|max-depth|maxdepth|threads|max-columns|max-filesize|replace|sort|sortr|color|colors|encoding|engine|ignore-file|pre|pre-glob|path-separator|context-separator|field-context-separator|field-match-separator))\z/,
);
# text_words(words, i, tool): the words after the tool at i that are a search pattern or a program, not a file.
# Returns (skip: index => 1, programs to read as code).
sub text_words {
  my ($w, $i, $tool) = @_;
  my (%skip, @code);
  if ($tool eq 'grep' || $tool eq 'rg') {
    my @a = @$w[$i + 1 .. $#$w];
    return ({}, []) if grep { /\A(?:-[A-Za-z]*[ef]|--(?:regexp|file)(?:=|\z))/ } @a;
    my $take = $takes{$tool};
    for (my $k = $i + 1; $k <= $#$w; $k++) {
      my $x = $w->[$k];
      if ($x eq '--') { $skip{ $k + 1 } = 1; last }
      if ($x =~ $take) { $k++; next }
      if ($x !~ /\A-./s) { $skip{$k} = 1; last }
    }
  } elsif ($tool eq 'sed') {
    my @a = @$w[$i + 1 .. $#$w];
    # Edited in place, nothing is printed.
    return ({ map { $_ => 1 } $i + 1 .. $#$w }, []) if grep { /\A-[nErsz]*i|\A--in-place/ } @a;
    my $given = grep { /\A(?:-[nErsz]*[ef]|--(?:expression|file)(?:=|\z))/ } @a;
    for (my $k = $i + 1; $k <= $#$w; $k++) {
      my $x = $w->[$k];
      my $program;
      if ($x =~ /\A(?:-[nErsz]*e|--expression)\z/) { $program = ++$k }
      elsif ($x =~ /\A-[nErsz]*[fl]\z/) { $k++ }
      elsif (!$given && $x !~ /\A-./s) { $program = $k; $given = 1 }
      next unless defined $program && $program <= $#$w;
      $skip{$program} = 1;
      # `r file` and `R file` in a sed program read a file.
      push @code, map { "cat $_" } $w->[$program] =~ /(?:\A|[;{}\n0-9\$\/])[ \t]*[rR][ \t]+([^\n;}]+)/g;
    }
  } elsif ($tool eq 'awk') {
    for (my $k = $i + 1; $k <= $#$w; $k++) {
      my $x = $w->[$k];
      if ($x =~ /\A-[Fve]\z/) { $k++; next }
      last if $x eq '-f';
      next if $x =~ /\A-./s;
      $skip{$k} = 1; push @code, $x; last;
    }
  } else {   # jq, yq
    my $program = !grep { $_ eq '-f' || $_ eq '--from-file' } @$w[$i + 1 .. $#$w];
    for (my $k = $i + 1; $k <= $#$w; $k++) {
      my $x = $w->[$k];
      if ($x =~ /\A--(?:arg|argjson)\z/) { @skip{ $k + 1, $k + 2 } = (1, 1); $k += 2 }
      elsif ($x =~ /\A--(?:slurpfile|rawfile|argfile)\z/) { $skip{ $k + 1 } = 1; $k += 2 }   # the file after the name counts
      elsif ($x =~ /\A(?:--indent|-L)\z/) { $k++ }
      elsif ($x =~ /\A-./s || ($tool eq 'yq' && $x =~ /\A(?:e|ea|eval|eval-all)\z/)) { next }
      elsif ($program) { $skip{$k} = 1; last }
    }
  }
  return (\%skip, \@code);
}
# names(words, all): the first settings file the words of one command name, and whether the command copies it.
# Without `all`, only a command that reads files is looked at.
sub names {
  my ($w, $all) = @_;
  my $at = command_at($w);
  my $first = $at < 0 ? '' : base($w->[$at]);
  return () if !$all && $first =~ /\A(?:echo|printf|gh)\z/;
  my (%skip, $reads, $git);
  for my $i (0 .. $#$w) {
    my $x = base($w->[$i]);
    $git = 1 if $x eq 'git';
    # `-exec sh -c` reads through its code.
    $reads = 1 if $reader{$x} || ($git && $git_reader{$x}) || ($x =~ $shell_re && $i && $w->[ $i - 1 ] =~ /\A-(?:exec|execdir|ok)\z/);
  }
  return () unless $reads || $all;
  my (@programs, $tools);
  # A pattern or a program is only that after the command word, `-exec` or `git`.
  for my $i (0 .. $#$w) {
    my $x = base($w->[$i]);
    my $tool = $x =~ /\A(?:e|f)?grep\z/ ? 'grep' : $x =~ /\A(?:rg|sed|awk|jq|yq)\z/ ? $x : $x eq 'gawk' ? 'awk' : next;
    next unless $i == $at || ($i && $w->[ $i - 1 ] =~ /\A-(?:exec|execdir|ok)\z/) || ($git && $x eq 'grep');
    last if ++$tools > 8;   # each scans the words after it; past this, they are all judged as names
    my ($text, $code) = text_words($w, $i, $tool);
    @skip{ keys %$text } = (1) x keys %$text;
    push @programs, @$code;
  }
  for my $i (0 .. $#$w) {
    my $x = $w->[$i];
    if ($x =~ /\A--(?:env-file|exclude|exclude-dir|ignore|ignore-glob)\z/) { @skip{ $i, $i + 1 } = (1, 1) }
    elsif ($x =~ /\A(?:!|--(?:env-file|exclude|exclude-dir|ignore|ignore-glob)=)/) { $skip{$i} = 1 }
    elsif ($git && $x =~ /\A(?:-[a-zA-Z]*m|--message)\z/) { $skip{ $i + 1 } = 1 }
    elsif ($git && $x =~ /\A(?:-m|--message=)./s) { $skip{$i} = 1 }
  }
  # Only the sources of a copy count, and `tee` and `dd of=` write.
  if ($copier{$first}) {
    my ($last, $files, $target);
    for my $i ($at + 1 .. $#$w) {
      my $x = $w->[$i];
      if ($x =~ /\A(?:-t|--target-directory)\z/) { $target = 1; $skip{ $i + 1 } = 1 }
      elsif ($x =~ /\A--target-directory=/) { $target = 1; $skip{$i} = 1 }
      elsif ($x !~ /\A-./s && !$skip{$i}) { $last = $i; $files++ }
    }
    $skip{$last} = 1 if !$target && ($files // 0) > 1;
  } elsif ($first eq 'tee') { @skip{ $at + 1 .. $#$w } = (1) x ($#$w - $at) }
  elsif ($first eq 'dd') { @skip{ grep { $w->[$_] =~ /\Aof=/ } 0 .. $#$w } = (1) x @$w }
  for my $i (0 .. $#$w) {
    next if $skip{$i};
    my $x = $w->[$i];
    $x = substr($x, 2) if $x =~ /\A-[A-Za-z0-9]./s;   # a value written on its short option
    next if $x =~ /\A--[^=]*\z/;
    my $name = secret_name($x, 1);
    return ($name, $copier{$first}) if defined $name;
  }
  for (@programs) { my $name = in_text($_); return ($name, 0) if defined $name }
  return ();
}
# in_text(code): a name in code given to an interpreter. It counts when it is quoted on its own or ends a quoted path, or
# when a program that shows or copies files stands before it on the line (a command). A name in running text does not.
sub in_text {
  my ($code) = @_;
  for my $line (split /\n/, $code) {
    next unless $line =~ /env/i;
    my $from = $line =~ /(?<![\w.-])(?:cat|head|tail|less|bat|tac|grep|rg|awk|sed|cut|base64|xxd|od|hexdump|strings|nl|cp|mv|scp|rsync|tar|curl|diff)(?![\w.-])/ ? $+[0] : undef;
    while ($line =~ /([^\s"'`(),;=\[\]<>|&+]+)/g) {
      my ($token, $start, $end) = ($1, $-[0], $+[0]);
      next unless $token =~ /env/i;
      my $name = secret_name($token, 1) // next;
      my $before = substr($line, $start > 4 ? $start - 4 : 0, $start > 4 ? 4 : $start);
      my $quoted = substr($line, $end, 2) =~ /\A\\?(["'`])/ && ($token =~ m{/} || $before =~ /$1[<>+]{0,2}[ \t]*\z/);
      return $name if $quoted || (defined $from && $from <= $start);
    }
  }
  return undef;
}

# ---- Text that runs is code.
# runs(words): what the command does with code. Returns (stdin: 'shell', 'code' or ''; inline shell texts; inline code).
sub runs {
  my ($w) = @_;
  my (@shell, @code, $stdin);
  my $at = command_at($w);
  my $first = $at < 0 ? '' : base($w->[$at]);
  return ('', [], []) if $first =~ /\A(?:echo|printf|gh)\z/;
  for my $i (0 .. $#$w) {
    my $x = base($w->[$i]);
    if (($x eq 'eval' && !($i && base($w->[ $i - 1 ]) eq 'deno')) || $x eq 'ssh') {
      # All that follows is one command text, and reading it finds what stands inside.
      push @shell, join ' ', @$w[$i + 1 .. $#$w]; $stdin //= 'shell'; last;
    }
    elsif (($x eq '.' || $x eq 'source') && $i == $at) { $stdin //= 'shell' if $i < $#$w && $w->[ $i + 1 ] =~ m{\A(?:-|/dev/stdin|<\(\))\z} }
    elsif ($x =~ $shell_re) {
      my ($given, $file);
      for my $k ($i + 1 .. $#$w) {
        if ($w->[$k] =~ /\A-[A-Za-z]*c\z/) { push @shell, $w->[ $k + 1 ] // ''; $given = 1; last }
        if ($w->[$k] =~ /\A-[A-Za-z]*s/) { last }
        next if $w->[$k] =~ /\A[-+]/;
        $file = 1; last;
      }
      $stdin //= 'shell' unless $given || $file;
    } elsif ($x =~ $lang_re) {
      my ($given, $file);
      for my $k ($i + 1 .. $#$w) {
        my $a = $w->[$k];
        last if $a =~ $lang_re;   # the next one looks at what follows it
        if ($a =~ /\A(?:-[A-Za-z0-9]*[ceE]|--eval|--print|-p|-r)\z/ || ($x eq 'deno' && $a eq 'eval')) {
          push @code, $w->[ $k + 1 ] // ''; $given = 1 unless $a eq '-p' || $a eq '-r';
        } elsif ($a =~ /\A(?:--eval=|--print=|-[lnpwsaix0-9]*[eEc])(.+)\z/s) { push @code, $1; $given = 1 }
        elsif ($a !~ /\A-/ && !$given) { $file = 1; last }
      }
      $stdin //= 'code' unless $given || $file;
    }
  }
  return ($stdin // '', \@shell, \@code);
}
# What the whole call runs: file name => 'shell' or 'code'.
my %run;
sub find_runs {
  my ($script, $depth) = @_;
  for my $pipe (@$script) {
    for my $i (0 .. $#$pipe) {
      my $cmd = $pipe->[$i];
      my $w = $cmd->{w} || [];
      my $at = command_at($w);
      # A command run by its path, or by a script's name.
      $run{ base($w->[$at]) } //= 'shell' if $at >= 0 && $w->[$at] =~ m{/|\.(?:sh|bash|zsh|py|js|mjs|cjs|ts|rb|pl|php)\z};
      my ($stdin, $shell) = runs($w);
      my $lang = grep { base($_) =~ $lang_re } @$w;
      my $sh = grep { my $b = base($_); $b =~ $shell_re || $b eq 'eval' || $b eq '.' || $b eq 'source' } @$w;
      if ($lang || $sh) {
        my $kind = $lang ? 'code' : 'shell';
        $run{ base($_) } = $kind for grep { !/\A-/ } @$w, @{ $cmd->{in} || [] };
        # `bash -c "$(cat x.sh)"`
        for my $sub (@{ $cmd->{sub} || [] }) { $run{ base($_) } = $kind for map { @{ $_->{w} || [] } } map { @$_ } @$sub }
      }
      # `cat x.sh | sh`
      if ($stdin) { for my $up (@$pipe[0 .. $i - 1]) { $run{ base($_) } = $stdin for grep { !/\A-/ } @{ $up->{w} || [] } } }
      if ($depth < 3) { find_runs(split_text($_), $depth + 1) for @$shell }
      find_runs($_, $depth) for @{ $cmd->{sub} || [] };
    }
  }
}
my %split;
sub split_text {
  my ($text) = @_;
  return $split{$text} //= do { my $t = $text; pos($t) = 0; split_script(\$t, '') };
}
# given(command): the text the command passes on: heredocs, <<<, and the words of echo or printf.
sub given {
  my ($cmd) = @_;
  my @text = @{ $cmd->{doc} || [] };
  my $w = $cmd->{w} || [];
  my $at = command_at($w);
  if ($at >= 0 && base($w->[$at]) =~ /\A(?:echo|printf)\z/) {
    (my $said = join ' ', @$w[$at + 1 .. $#$w]) =~ s/\\n/\n/g;
    push @text, $said;
  }
  return @text;
}
sub found { my ($name, $copy) = @_; return { name => $name, copy => $copy } }
# judge(script, depth, run): the first refusal. run: what reads this script's output as code ('shell', 'code' or '').
sub judge;
sub as_code {
  my ($kind, $text, $depth) = @_;
  return undef unless length $text;
  if ($kind eq 'code') { my $name = in_text($text); return defined $name ? found($name) : undef }
  return $text =~ /env/i ? found('code in code in code') : undef if $depth >= 3;
  return judge(split_text($text), $depth + 1, '');
}
sub judge {
  my ($script, $depth, $outer) = @_;
  my @earlier;
  for my $pipe (@$script) {
    my @all = @$pipe;
    # `for …; do echo …; done | sh`: what came before feeds the same shell. Taken once.
    if (base(($pipe->[0]{w} || [])->[0] // '') =~ /\A(?:done|fi|esac)\z/ && grep { (runs($_->{w} || []))[0] } @all) { unshift @all, splice @earlier }
    else { push @earlier, @all }
    my @stdin = map { (runs($_->{w} || []))[0] } @all;
    # What reads the output of each command: a runner further down the pipe, or what runs the file it goes to.
    my (@kind, %down, $swept);
    for my $i (reverse 0 .. $#all) {
      my $t = $all[$i]{w} || []; my $c = command_at($t);
      my @to = map { $run{ base($_) } } @{ $all[$i]{out} || [] }, $c >= 0 && base($t->[$c]) eq 'tee' ? @$t[ $c + 1 .. $#$t ] : ();
      $down{$_} = 1 for grep { $_ } @to, $i < $#all ? $stdin[ $i + 1 ] : ();
      $kind[$i] = { %down };
      $kind[$i]{$_} = 1 for grep { $_ } $stdin[$i], $outer;
    }
    for my $i (0 .. $#all) {
      my $cmd = $all[$i];
      my $w = $cmd->{w} || [];
      my ($name, $copy) = names($w, 0);
      return found($name, $copy) if defined $name;
      for (@{ $cmd->{in} || [] }) { my $n = secret_name($_, 0); return found($n) if defined $n }
      # `| xargs cat`: what came before are file names.
      if ((grep { base($_) eq 'xargs' } @$w) && (grep { my $b = base($_); $reader{$b} || $b =~ $shell_re } @$w)) {
        my @new = @all[ ($swept // 0) .. $i - 1 ]; $swept = $i;
        for my $up (@new) {
          my ($n) = names($up->{w} || [], 1);
          ($n) = names([ map { split ' ' } @{ $up->{doc} || [] } ], 1) unless defined $n;
          return found($n) if defined $n;
        }
      }
      my (undef, $shell, $code) = runs($w);
      for (@$shell) { my $r = as_code('shell', $_, $depth); return $r if $r }
      for (@$code) { my $r = as_code('code', $_, $depth); return $r if $r }
      # Its heredoc, echo or printf text runs: here, further down the pipe, in the caller, or from a file it goes to.
      my @as = sort keys %{ $kind[$i] };
      for my $text (@as ? given($cmd) : ()) {
        for my $kind (@as) { my $r = as_code($kind, $text, $depth); return $r if $r }
      }
      # Substitutions and groups. Their output runs when this command, or one further on, runs what it gets. Under a
      # command that reads files, their words name files too.
      my $at = command_at($w);
      my $head = $at < 0 ? '' : base($w->[$at]);
      my $reads = $head !~ /\A(?:echo|printf|gh|git)\z/ && grep { $reader{ base($_) } } @$w;
      my $eats = $head =~ /\A(?:echo|printf|gh|git)\z/ ? ''
        : (grep { base($_) =~ $lang_re } @$w) ? 'code'
        : (grep { my $b = base($_); $b =~ $shell_re || $b eq 'eval' || $b eq 'ssh' || $b eq '.' || $b eq 'source' } @$w) ? 'shell' : '';
      for my $sub (@{ $cmd->{sub} || [] }) {
        my $r = judge($sub, $depth, $eats || $as[0] || '');
        return $r if $r;
        next unless $reads;
        for (map { @{ $_->{w} || [] } } map { @$_ } @$sub) { my $n = secret_name($_, 1); return found($n) if defined $n }
      }
    }
  }
  return undef;
}

my $why = floor();
if (!defined $why) {
  my $script = split_text($command);
  find_runs($script, 0);
  if (my $r = judge($script, 0, '')) {
    (my $name = substr($r->{name}, 0, 80)) =~ s/[\x00-\x1f]/ /g;
    $why = $r->{copy} ? "agents don't copy settings files ($name). The owner runs this line in their own terminal." : "$shown Named: $name";
  }
}
print "deny\tai-guard: $why\n" if defined $why;
print "end\n";
close STDOUT or die "cannot write the answer\n";
