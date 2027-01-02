// A token is verified or it is not read (docs/security.md, "How we know who you are"). Decoding one shows what it says
// without asking who wrote it, so code in src/ that decodes is refused, and so are the settings that would have a
// library do it for us or keep a copy of the session in the browser.
//
// What the scan cannot see. It reads one file at a time and looks for names and shapes:
//   - a decoder split over several files, or one that reads the decoded text without `JSON.parse`;
//   - a token taken apart without `split` (`indexOf` and `slice`, a regular expression match), or decoded by another
//     function than the ones below, or with an encoding held in a variable;
//   - a library it has no name for, and one that a dependency uses inside itself;
//   - a module name or property name built at run time, and a setting that reaches the configuration from outside src/.
// Review covers those.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const src = join(import.meta.dirname, "../../src");

/** Accepted hits, as "file: finding", each with the reason. An entry counts while its file is there, and must still hit. */
const ALLOWED: Record<string, string> = {
  "src/server/email/seal.ts: hand-written decoder in open": "AES-256-GCM: `final()` checks the tag before the text is parsed",
};

/** Refused wherever the name appears: a call, an import (renamed or not), a property, or `x["name"]`. */
const NAMES = new Set(["decodeJwt", "decodeProtectedHeader", "jwtDecode", "jwt_decode", "UnsecuredJWT", "socialProviders", "genericOAuth", "cookieCache"]);
/** Refused when imported from better-auth. As a field name, `phoneNumber` is anybody's. */
const PLUGINS = ["emailOTP", "phoneNumber", "magicLink"];
const REFUSED_MODULE = /^(jwt-decode|jsonwebtoken)(?=\/|$)/;
/** Allowed by name only: taking all of one would hide which function is used. */
const NAMED_ONLY = /^(jose|better-auth\/plugins)(?=\/|$)/;

const textOf = (node: ts.Node | undefined) => (node && ts.isStringLiteralLike(node) ? node.text : undefined);

/** The module a node loads, and whether it says by name what it takes from it. */
function loads(node: ts.Node): { from: string; byName: boolean } | undefined {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause;
    const byName = !clause || (!clause.name && !(clause.namedBindings && ts.isNamespaceImport(clause.namedBindings)));
    return { from: textOf(node.moduleSpecifier)!, byName };
  }
  if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
    return { from: textOf(node.moduleSpecifier)!, byName: !!node.exportClause && ts.isNamedExports(node.exportClause) };
  }
  let loaded: ts.Node | undefined;
  if (ts.isExternalModuleReference(node)) loaded = node.expression;
  if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.getText() === "require")) loaded = node.arguments[0];
  const from = textOf(loaded);
  return from === undefined ? undefined : { from, byName: false };
}

function moduleFinding({ from, byName }: { from: string; byName: boolean }): string | undefined {
  const refused = REFUSED_MODULE.exec(from);
  if (refused) return `import of ${refused[1]}`;
  const whole = NAMED_ONLY.exec(from);
  return whole && !byName ? `all of ${whole[1]}` : undefined;
}

/** A name written as text: `x["name"]`, `{ "name": … }`, `{ ["name"]: … }`, `const { "name": x }`, `import { "name" as x }`. The same word in a sentence is not one. */
function isNameAsText(node: ts.Node): node is ts.StringLiteralLike {
  if (!ts.isStringLiteralLike(node)) return false;
  const parent = node.parent;
  if (ts.isElementAccessExpression(parent)) return parent.argumentExpression === node;
  if (ts.isBindingElement(parent) || ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return parent.propertyName === node;
  return ts.isComputedPropertyName(parent) || (ts.isPropertyAssignment(parent) && parent.name === node);
}

const refusedName = (node: ts.Node) => ((ts.isIdentifier(node) || isNameAsText(node)) && NAMES.has(node.text) ? node.text : undefined);

/** The plugins an import or re-export takes from better-auth, by their own names, renamed or not. */
function pluginsTaken(node: ts.Node): string[] {
  if (!ts.isImportSpecifier(node) && !ts.isExportSpecifier(node)) return [];
  const statement = ts.isImportSpecifier(node) ? node.parent.parent.parent : node.parent.parent;
  const name = (node.propertyName ?? node.name).text;
  return textOf(statement.moduleSpecifier)?.startsWith("better-auth") && PLUGINS.includes(name) ? [`plugin ${name}`] : [];
}

const splitsOnDot = (node: ts.CallExpression) => {
  const [by] = node.arguments;
  if (!ts.isPropertyAccessExpression(node.expression) || node.expression.name.text !== "split" || !by) return false;
  return textOf(by) === "." || (ts.isRegularExpressionLiteral(by) && /\\\.|\[\.\]/.test(by.text));
};

const decodesBase64 = (node: ts.CallExpression) => {
  const called = node.expression.getText();
  if (/(^|\.)atob$/.test(called) || /(^|\.)base64(url)?\.decode$/i.test(called)) return true;
  return called === "Buffer.from" && /^base64(url)?$/i.test(textOf(node.arguments[1]) ?? "");
};

/** The nearest function around a node that has a name: `function name`, a method, or `name = () => …`. "" outside of one. */
function functionAround(node: ts.Node): string {
  for (let at = node.parent; at; at = at.parent) {
    if ((ts.isFunctionDeclaration(at) || ts.isMethodDeclaration(at) || ts.isFunctionExpression(at)) && at.name) return at.name.getText();
    const holder = ts.isArrowFunction(at) || ts.isFunctionExpression(at) ? at.parent : undefined;
    if (holder && (ts.isVariableDeclaration(holder) || ts.isPropertyAssignment(holder))) return holder.name.getText();
  }
  return "";
}

type Pieces = { split: boolean; base64: boolean; json: boolean };
const complete = (p: Pieces) => p.split && p.base64 && p.json;

/** One finding for each function that holds a whole decoder, and one for the file when the rest of it adds up to one. */
function decoders(pieces: Map<string, Pieces>): string[] {
  const named = [...pieces].filter(([name, p]) => name !== "" && complete(p)).map(([name]) => name);
  const rest = [...pieces].filter(([name]) => !named.includes(name)).map(([, p]) => p);
  const spread = { split: rest.some((p) => p.split), base64: rest.some((p) => p.base64), json: rest.some((p) => p.json) };
  return [...named.map((name) => `hand-written decoder in ${name}`), ...(complete(spread) ? ["hand-written decoder"] : [])];
}

/** What the file does that is refused. */
function findings(code: string, file = "planted.ts"): string[] {
  const found = new Set<string>();
  const pieces = new Map<string, Pieces>();
  const visit = (node: ts.Node) => {
    const loaded = loads(node);
    for (const finding of [refusedName(node), loaded && moduleFinding(loaded), ...pluginsTaken(node)]) if (finding) found.add(finding);
    if (ts.isCallExpression(node)) {
      const name = functionAround(node);
      const p = pieces.get(name) ?? { split: false, base64: false, json: false };
      pieces.set(name, { split: p.split || splitsOnDot(node), base64: p.base64 || decodesBase64(node), json: p.json || node.expression.getText() === "JSON.parse" });
    }
    ts.forEachChild(node, visit);
  };
  visit(ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true));
  return [...found, ...decoders(pieces)];
}

describe("code that reads a token without verifying it", () => {
  it.each([
    ["a library call", "const claims = decodeJwt(token);", "decodeJwt"],
    ["a call on a namespace", "jose.decodeProtectedHeader(token);", "decodeProtectedHeader"],
    ["a call by its name as text", 'jose["decodeJwt"](token);', "decodeJwt"],
    ["a renamed import", 'import { decodeJwt as read } from "jose";\nread(token);', "decodeJwt"],
    ["jsonwebtoken, the old way", 'import jwt = require("jsonwebtoken");', "import of jsonwebtoken"],
    ["a renamed default import", 'import read from "jwt-decode";\nread(token);', "import of jwt-decode"],
    ["another name of the same", "jwtDecode(token);", "jwtDecode"],
    ["its older name", "jwt_decode(token);", "jwt_decode"],
    ["an unsigned token", 'import { UnsecuredJWT as U } from "jose";\nU.decode(token);', "UnsecuredJWT"],
    ["jsonwebtoken", 'import jwt from "jsonwebtoken";', "import of jsonwebtoken"],
    ["jsonwebtoken, required", 'const jwt = require("jsonwebtoken");', "import of jsonwebtoken"],
    ["jsonwebtoken, re-exported", 'export { verify } from "jsonwebtoken";', "import of jsonwebtoken"],
    ["all of jose", 'import * as jose from "jose";', "all of jose"],
    ["all of jose, passed on", 'export * from "jose";', "all of jose"],
    ["jose loaded later", 'const jose = await import("jose");', "all of jose"],
    ["social providers", 'betterAuth({ socialProviders: { google: { clientId, clientSecret } } });', "socialProviders"],
    ["social providers, shorthand", "betterAuth({ socialProviders });", "socialProviders"],
    ["a generic provider", 'import { genericOAuth as oauth } from "better-auth/plugins";', "genericOAuth"],
    ["a session copy in the browser", "betterAuth({ session: { cookieCache: { enabled: true } } });", "cookieCache"],
    ["a session copy, quoted", 'betterAuth({ session: { "cookieCache": options } });', "cookieCache"],
    ["a computed setting name", 'betterAuth({ session: { ["cookieCache"]: options } });', "cookieCache"],
    ["numeric codes", 'import { emailOTP } from "better-auth/plugins";', "plugin emailOTP"],
    ["phone sign-in, renamed", 'import { phoneNumber as phone } from "better-auth/plugins";', "plugin phoneNumber"],
    ["the library's own links", 'import { magicLink } from "better-auth/plugins/magic-link";', "plugin magicLink"],
    ["a plugin passed on", 'export { magicLink as links } from "better-auth/plugins";', "plugin magicLink"],
    ["a plugin loaded later", 'const m = await import("better-auth/plugins/email-otp");', "all of better-auth/plugins"],
    ["every plugin at once", 'import * as plugins from "better-auth/plugins";', "all of better-auth/plugins"],
    ["a token split by hand", 'const claims = JSON.parse(atob(token.split(".")[1]!));', "hand-written decoder"],
    [
      "the middle part through Buffer",
      'const [, middle] = token.split(".", 3);\nconst claims = JSON.parse(Buffer.from(middle!, "base64url").toString());',
      "hand-written decoder",
    ],
    ["a pattern as the separator", 'const part = token.split(/\\./)[1];\nJSON.parse(window.atob(part));', "hand-written decoder"],
    ["a character class as the separator", 'const part = token.split(/[.]/)[1];\nJSON.parse(atob(part));', "hand-written decoder"],
    ["a renamed import, quoted", 'import { "decodeJwt" as read } from "jose";\nread(token);', "decodeJwt"],
    ["a quoted name, taken out", 'const { "decodeJwt": read } = lib;', "decodeJwt"],
    ["a plugin, quoted", 'import { "magicLink" as links } from "better-auth/plugins";', "plugin magicLink"],
    ["a decoder in a method", 'const k = { peek(t) { return JSON.parse(atob(t.split(".")[1])); } };', "hand-written decoder in peek"],
    [
      "a second decoder beside an accepted one",
      'function open(t) { return JSON.parse(atob(t.split(".")[1])); }\nconst peek = (t) => t.split(".").map((p) => JSON.parse(atob(p)));',
      "hand-written decoder in peek",
    ],
    [
      "a decoder spread over functions",
      'const middle = (t) => t.split(".")[1];\nconst bytes = (t) => atob(middle(t));\nconst claims = (t) => JSON.parse(bytes(t));',
      "hand-written decoder",
    ],
    ["a library's base64", 'const part = token.split(".")[1];\nJSON.parse(text(base64url.decode(part)));', "hand-written decoder"],
  ])("is refused: %s", (_what, code, finding) => {
    expect(findings(code)).toContain(finding);
  });

  it.each([
    ["a verified token", 'import { jwtVerify, createRemoteJWKSet } from "jose";\nawait jwtVerify(token, key, { algorithms: ["RS256"] });'],
    ["a comment", "// keep session.cookieCache off, never call decodeJwt\nconst a = 1;"],
    ["base64 that is only encoded", 'const t = randomBytes(24).toString("base64url");\nJSON.parse(body);\nhost.split(".");'],
    ["a split on a dot alone", 'const [id, at] = cookie.split(".");\nJSON.parse(body);'],
    ["base64 without JSON", "const bytes = atob(value);"],
    ["a file read as base64", 'JSON.parse(text);\nBuffer.from(file, "base64");'],
    ["other plugins", 'import { nextCookies } from "better-auth/next-js";\nimport { createAuthEndpoint } from "better-auth/api";'],
    ["a field called like a plugin", "const row = { phoneNumber: input.phoneNumber };"],
  ])("lets through %s", (_what, code) => {
    expect(findings(code)).toEqual([]);
  });

  it("is not in src/", () => {
    const files = readdirSync(src, { recursive: true, encoding: "utf8" }).filter((f) => /\.[cm]?[jt]sx?$/.test(f) && !/\.test\.tsx?$/.test(f));
    expect(files.length).toBeGreaterThan(0);
    const found = files.flatMap((f) => findings(readFileSync(join(src, f), "utf8"), f).map((finding) => `src/${f}: ${finding}`));
    const accepted = Object.keys(ALLOWED).filter((key) => existsSync(join(src, "..", key.split(": ")[0]!)));
    expect(found.sort(), "verify the token instead (docs/security.md); a real exception goes into ALLOWED with its reason").toEqual(accepted.sort());
  });
});
