/**
 * Static walk behind tests/unit/workspace-guard.test.ts (CLK-379). getContext() refuses a request whose page shows
 * another workspace than the session's, so what has to hold is: every server action and route handler calls it, no new
 * code takes the session's workspace some other way, and no form posts such an action before the scripts load, which
 * would send it without the header.
 *
 * What it cannot see: a getContext() on only one path, or after a write; an action handed to a form through a variable
 * or a prop. Review covers those.
 */
import { relative } from "node:path";
import ts from "typescript";
import { declarationsOf, reacher, type Check } from "./action-auth";
import { Analysis, createProgram, hasUseServer, isFn, isRouteFile, ROUTE_HANDLERS, walk } from "./input-boundary";

const CONTEXT: Check = { file: "src/server/context.ts", names: new Set(["getContext"]) };
/** Each of these reaches a workspace without the check getContext() makes. */
export const OTHER_WAYS = ["getOptionalContext", "resolveMembership", "activeWorkspaceId"];

export type GuardWalk = {
  /** Every server action and route handler as "path:name", and those that never call getContext(). */
  entries: string[];
  unguarded: string[];
  /** "name:path" for every file that says one of OTHER_WAYS. */
  otherWays: string[];
  /** Where a form or useActionState() is given a server action itself: the file that does, and the action's key. */
  handedToForms: { form: string; action: string }[];
};

/** The names in `expression` that stand for a value, outside any function written there. */
function values(expression: ts.Node): ts.Identifier[] {
  if (isFn(expression)) return [];
  if (ts.isIdentifier(expression)) return [expression];
  // `save.bind(null, id)` still posts `save`; any other call hands over what it returns.
  if (ts.isCallExpression(expression)) {
    const callee = expression.expression;
    return ts.isPropertyAccessExpression(callee) && callee.name.text === "bind" ? values(callee.expression) : [];
  }
  const found: ts.Identifier[] = [];
  ts.forEachChild(expression, (child) => void found.push(...values(child)));
  return found;
}

/** What a node gives to a form: the value of `action={…}` or `formAction={…}`, or the function of `useActionState()`. */
function formAction(node: ts.Node): ts.Node | undefined {
  if (ts.isCallExpression(node)) return node.expression.getText() === "useActionState" ? node.arguments[0] : undefined;
  if (!ts.isJsxAttribute(node) || !["action", "formAction"].includes(node.name.getText())) return undefined;
  return node.initializer && ts.isJsxExpression(node.initializer) ? node.initializer.expression : undefined;
}

export function workspaceGuard(root: string, virtual: Record<string, string> = {}): GuardWalk {
  const { program, files } = createProgram(root, virtual);
  const checker = program.getTypeChecker();
  const analysis = new Analysis(program);
  const reaches = reacher(checker, root);
  const result: GuardWalk = { entries: [], unguarded: [], otherWays: [], handedToForms: [] };

  /** The action's "path:name", when `identifier` is an export of a "use server" file. */
  const serverAction = (identifier: ts.Identifier): string | undefined => {
    const declared = declarationsOf(checker, identifier).find((d) => hasUseServer(d.getSourceFile().statements));
    return declared && `${relative(root, declared.getSourceFile().fileName)}:${ts.getNameOfDeclaration(declared)?.getText()}`;
  };

  for (const fileName of files) {
    const file = program.getSourceFile(fileName)!;
    const path = relative(root, fileName);
    const server = hasUseServer(file.statements);
    for (const [name, fn] of server || isRouteFile(path) ? analysis.exportsOf(file) : []) {
      if (!server && !ROUTE_HANDLERS.has(name)) continue;
      const key = `${path}:${name}`;
      result.entries.push(key);
      // One the walk can't follow counts as unguarded.
      if (!fn || !reaches(CONTEXT, fn.body)) result.unguarded.push(key);
    }
    walk(file, (node) => {
      if ((ts.isIdentifier(node) || ts.isStringLiteral(node)) && OTHER_WAYS.includes(node.text)) result.otherWays.push(`${node.text}:${path}`);
      const given = formAction(node);
      for (const action of given ? values(given).map(serverAction) : []) if (action) result.handedToForms.push({ form: path, action });
    });
  }
  result.otherWays = [...new Set(result.otherWays)].sort();
  return result;
}
