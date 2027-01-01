// CLK-354: Next checks where a request comes from only for server actions. A route handler that changes something is open
// to any page the user visits unless it checks the origin itself, so each one must call `ownOrigin` (docs/security.md).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const app = join(import.meta.dirname, "../../src/app");
const WRITES = ["POST", "PUT", "PATCH", "DELETE"];

/** Handlers that may be called from anywhere, each with the reason. */
const EXEMPT: Record<string, string> = {
  "api/billing/webhook/[provider]/route.ts": "called by the payment provider, which has no session and no Origin; the signature is the check",
  "api/csp-report/route.ts": "browsers send CSP reports with no session and often no origin; it only writes a log line, within its own limits",
};

/** The write methods a route file exports, however it exports them, and whether it calls `ownOrigin`. */
function routeFacts(source: string): { writes: string[]; checksOrigin: boolean } {
  const file = ts.createSourceFile("route.ts", source, ts.ScriptTarget.Latest, true);
  const exported: string[] = [];
  let everything = false;
  for (const node of file.statements) {
    const isExport = ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (isExport && ts.isFunctionDeclaration(node) && node.name) exported.push(node.name.text);
    // The text covers a destructured `export const { GET, POST } = handler` as well.
    if (isExport && ts.isVariableStatement(node)) exported.push(...node.declarationList.declarations.flatMap((d) => d.name.getText().match(/\w+/g) ?? []));
    if (ts.isExportDeclaration(node)) {
      if (node.exportClause && ts.isNamedExports(node.exportClause)) exported.push(...node.exportClause.elements.map((e) => e.name.text));
      else everything = true; // `export * from`: what it brings can't be seen here
    }
  }
  let checksOrigin = false;
  const visit = (node: ts.Node) => {
    if (ts.isCallExpression(node) && node.expression.getText() === "ownOrigin") checksOrigin = true;
    ts.forEachChild(node, visit);
  };
  visit(file);
  return { writes: everything ? WRITES : WRITES.filter((m) => exported.includes(m)), checksOrigin };
}

const routes = readdirSync(app, { recursive: true, encoding: "utf8" }).filter((f) => /(^|\/)route\.[jt]sx?$/.test(f));
const unchecked = routes.filter((f) => {
  const { writes, checksOrigin } = routeFacts(readFileSync(join(app, f), "utf8"));
  return writes.length > 0 && !checksOrigin;
});

describe("route handlers that change something", () => {
  it("check the origin, or are exempt for a reason", () => {
    expect(routes).toContain("(app)/tracker/stop/route.ts");
    expect(unchecked.sort()).toEqual(Object.keys(EXEMPT).sort());
  });

  it.each([
    ["a function", "export async function POST() {}", ["POST"]],
    ["a constant", "export const DELETE = handler;", ["DELETE"]],
    ["a destructured handler", "export const { GET, POST } = handler;", ["POST"]],
    ["a named export", "function PUT() {}\nexport { PUT };", ["PUT"]],
    ["a renamed re-export", 'export { handle as PATCH } from "./handle";', ["PATCH"]],
    ["everything of another file", 'export * from "./handle";', WRITES],
    ["a read", "export function GET() {}\nfunction POST() {}", []],
  ])("sees %s", (_what, source, writes) => {
    expect(routeFacts(source)).toEqual({ writes, checksOrigin: false });
  });

  it("wants a call, not a mention", () => {
    expect(routeFacts('import { ownOrigin } from "x"; // ownOrigin()\nexport function POST() {}').checksOrigin).toBe(false);
    expect(routeFacts("export function POST(r) { if (!ownOrigin(r)) return; }").checksOrigin).toBe(true);
  });
});
