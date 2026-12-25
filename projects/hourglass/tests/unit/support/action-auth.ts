/**
 * Static walk behind tests/unit/action-auth.test.ts (CLK-87): which exported server actions never reach getContext() or
 * getSession(). A call counts when it is in the action or in any function of ours that the action calls, at any depth.
 *
 * What it cannot see: a call made on only one path, or after the work it should guard, passes, and so does a caller
 * that reads the session and ignores the answer. Review and the integration tests cover those. Inline "use server"
 * functions are refused by tests/unit/input-boundary.test.ts.
 */
import { join, relative } from "node:path";
import ts from "typescript";
import { Analysis, createProgram, hasUseServer, isFn, walk } from "./input-boundary";

const AUTH = new Set(["getContext", "getSession"]);

/** What the callee of a call is declared as, imports followed. */
function declarationsOf(checker: ts.TypeChecker, callee: ts.Expression): ts.Declaration[] {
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

/** Every exported server action as "path:name", and those of them that never authenticate. */
export function actionAuth(root: string, virtual: Record<string, string> = {}): { actions: string[]; unauthenticated: string[] } {
  const { program, files } = createProgram(root, virtual);
  const checker = program.getTypeChecker();
  const analysis = new Analysis(program);
  const context = join(root, "src/server/context.ts");

  const reaches = (from: ts.Node, seen: Set<ts.Node>): boolean => {
    seen.add(from);
    let found = false;
    walk(from, (n) => {
      if (found || !ts.isCallExpression(n)) return;
      for (const declaration of declarationsOf(checker, n.expression)) {
        const name = ts.getNameOfDeclaration(declaration)?.getText() ?? "";
        if (AUTH.has(name) && declaration.getSourceFile().fileName === context) found = true;
        const body = bodyOf(declaration);
        if (!found && body && !seen.has(body)) found = reaches(body, seen);
      }
    });
    return found;
  };

  const actions: string[] = [];
  const unauthenticated: string[] = [];
  for (const fileName of files) {
    const file = program.getSourceFile(fileName)!;
    if (!hasUseServer(file.statements)) continue;
    for (const [name, fn] of analysis.exportsOf(file)) {
      const key = `${relative(root, fileName)}:${name}`;
      actions.push(key);
      // An export the walk can't follow (a wrapped function, say) counts as unauthenticated.
      if (!fn || !reaches(fn.body, new Set())) unauthenticated.push(key);
    }
  }
  return { actions, unauthenticated };
}
