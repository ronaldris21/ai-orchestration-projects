/**
 * Static walk behind tests/unit/action-auth.test.ts: which exported server actions never reach getContext() or
 * getSession() (CLK-87), and which write handlers of a route file never reach one of those or ownOrigin() (CLK-425).
 * A call counts when it is in the entry point or in any function of ours that it calls, at any depth.
 *
 * What it cannot see: a call made on only one path, or after the work it should guard, passes, and so does a caller
 * that reads the session and ignores the answer. Review and the integration tests cover those. Inline "use server"
 * functions are refused by tests/unit/input-boundary.test.ts.
 */
import { join, relative } from "node:path";
import ts from "typescript";
import { Analysis, createProgram, hasUseServer, isFn, isRouteFile, ROUTE_HANDLERS, walk } from "./input-boundary";

/** A check is a call to one of these functions, declared in that file. */
export type Check = { file: string; names: Set<string> };
const SESSION: Check = { file: "src/server/context.ts", names: new Set(["getContext", "getSession"]) };
const ORIGIN: Check = { file: "src/lib/app-origin.ts", names: new Set(["ownOrigin"]) };
const ROUTE_CHECKS = { origin: ORIGIN, session: SESSION };
const WRITES = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Whether a call to one of `check`'s functions is in `from` or in any function of ours that it calls. */
export function reacher(checker: ts.TypeChecker, root: string) {
  const reaches = (check: Check, from: ts.Node, seen = new Set<ts.Node>()): boolean => {
    seen.add(from);
    let found = false;
    walk(from, (n) => {
      if (found || !ts.isCallExpression(n)) return;
      for (const declaration of declarationsOf(checker, n.expression)) {
        const name = ts.getNameOfDeclaration(declaration)?.getText() ?? "";
        if (check.names.has(name) && declaration.getSourceFile().fileName === join(root, check.file)) found = true;
        const body = bodyOf(declaration);
        if (!found && body && !seen.has(body)) found = reaches(check, body, seen);
      }
    });
    return found;
  };
  return reaches;
}

/** What the callee of a call is declared as, imports followed. */
export function declarationsOf(checker: ts.TypeChecker, callee: ts.Expression): ts.Declaration[] {
  let symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(callee) ? callee.name : callee);
  if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  return symbol?.declarations ?? [];
}

/** The function behind a declaration of ours; React's `cache(fn)` is `fn`. */
function bodyOf(declaration: ts.Declaration) {
  if (declaration.getSourceFile().fileName.includes("/node_modules/")) return undefined;
  let value: ts.Node | undefined = ts.isVariableDeclaration(declaration) || ts.isPropertyAssignment(declaration) ? declaration.initializer : declaration;
  if (value && ts.isCallExpression(value) && value.expression.getText() === "cache") value = value.arguments[0];
  return isFn(value) ? value : undefined;
}

/** Ways to export from a route file that the list of its exports can miss. */
function hidesExports(file: ts.SourceFile): boolean {
  let hidden = file.statements.some((s) => (ts.isExportDeclaration(s) && !s.exportClause) || (ts.isExportAssignment(s) && !!s.isExportEquals));
  walk(file, (n) => {
    if (!ts.isPropertyAccessExpression(n) && !ts.isElementAccessExpression(n)) return;
    if (ts.isIdentifier(n.expression) && ["module", "exports"].includes(n.expression.text)) hidden = true;
  });
  return hidden;
}

export type AuthWalk = {
  /** Every exported server action as "path:name", and those of them that never authenticate. */
  actions: string[];
  unauthenticated: string[];
  /** Every write handler of a route file as "path:METHOD", and "path:METHOD:check" for each check it never reaches. */
  handlers: string[];
  unchecked: string[];
  /** Route files whose handlers can't all be listed, or where none is found. */
  unreadable: string[];
};

export function actionAuth(root: string, virtual: Record<string, string> = {}): AuthWalk {
  const { program, files } = createProgram(root, virtual);
  const checker = program.getTypeChecker();
  const analysis = new Analysis(program);

  const reaches = reacher(checker, root);

  const result: AuthWalk = { actions: [], unauthenticated: [], handlers: [], unchecked: [], unreadable: [] };
  for (const fileName of files) {
    const file = program.getSourceFile(fileName)!;
    const path = relative(root, fileName);
    // An export the walk can't follow (a wrapped function, say) counts as unchecked.
    if (hasUseServer(file.statements)) {
      for (const [name, fn] of analysis.exportsOf(file)) {
        const key = `${path}:${name}`;
        result.actions.push(key);
        if (!fn || !reaches(SESSION, fn.body)) result.unauthenticated.push(key);
      }
    }
    if (!isRouteFile(path)) continue;
    const exported = analysis.exportsOf(file);
    if (hidesExports(file) || !exported.some(([name]) => ROUTE_HANDLERS.has(name))) result.unreadable.push(path);
    for (const [name, fn] of exported) {
      if (!WRITES.has(name)) continue;
      const key = `${path}:${name}`;
      result.handlers.push(key);
      for (const [label, check] of Object.entries(ROUTE_CHECKS)) {
        if (!fn || !reaches(check, fn.body)) result.unchecked.push(`${key}:${label}`);
      }
    }
  }
  return result;
}
