// CLK-352: `ctx.role` is the role at the start of the request. A change must judge the role read again inside its
// transaction (src/server/current-role.ts), so a function in src/server that trusts the request's role is listed here.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const serverDir = join(import.meta.dirname, "../../src/server");

const READ = "a read: nothing is written";
const INVITES = "CLK-189 moves it to lockMembers";
const CATALOG = "CLK-359 moves it to lockMembers";
const TEAMMATE_TIME = "CLK-358 moves it to lockMembers";

/**
 * By file and top-level name: what trusts the request's role without calling `lockMembers`, and why that is so. An
 * entry that no longer does fails too. A new entry passes, so it is for review to refuse.
 *
 * What the check cannot see. A listed helper is a check of the role at the start of the request: a write that uses one
 * as its own check (`readCurrency(…) === null`, `accessible(me)`, `mayActFor`) is not caught. Nor is a write with no
 * role check, a role reached another way (`context.role`, `ctx["role"]`, `{ ...rest }`), or a function that calls
 * `lockMembers` too late, for someone else, or on only one of its paths. Review and the integration tests cover those.
 */
const LISTED: Record<string, string> = {
  "clients.ts:archiveClient": CATALOG,
  "clients.ts:createClient": CATALOG,
  "clients.ts:deleteClient": CATALOG,
  "clients.ts:renameClient": CATALOG,
  "clients.ts:restoreClient": CATALOG,
  "clients.ts:undoArchiveClient": CATALOG,
  "members.ts:countTeam": READ,
  "members.ts:createInvite": INVITES,
  "members.ts:listInvites": READ,
  "members.ts:pageInvites": READ,
  "members.ts:revokeInvite": INVITES,
  "members.ts:withSentInvites": READ,
  "picker-catalog.ts:loadPickerCatalog": READ,
  "project-page.ts:trackedPerProject": READ,
  "projects.ts:createProject": CATALOG,
  "projects.ts:deleteProject": CATALOG,
  "projects.ts:setArchived": CATALOG,
  "projects.ts:trackedSecondsByProject": READ,
  "projects.ts:updateProject": CATALOG,
  "rates.ts:readCurrency": READ,
  "reports.ts:buildEntryFilter": READ,
  "reports.ts:filterOptions": READ,
  "reports.ts:getDetailedExport": READ,
  "reports.ts:getWeeklyReport": READ,
  "roles.ts:mayInvite": "judges the role it is given; acceptInvite and keepInvite give it a locked one",
  "roles.ts:memberChangeDenied": "judges the roles it is given; applyMemberChange gives it the locked ones",
  "tags.ts:renameTag": CATALOG,
  "tags.ts:setArchived": CATALOG,
  "time-entries.ts:accessible": TEAMMATE_TIME,
  "time-entries.ts:caller": TEAMMATE_TIME,
  "time-entries.ts:listEntries": READ,
  "time-entries.ts:mayActFor": TEAMMATE_TIME,
  "timesheet.ts:readTimesheet": READ,
};

const calledName = ({ expression }: ts.CallExpression): string =>
  ts.isIdentifier(expression) ? expression.text : ts.isPropertyAccessExpression(expression) ? expression.name.text : "";

/** `ctx.role`, `me.role`, any `canManage…` call, or `role` destructured from anything. */
function trustsARole(node: ts.Node): boolean {
  if (ts.isPropertyAccessExpression(node)) return node.name.text === "role" && ["ctx", "me"].includes(node.expression.getText());
  if (ts.isCallExpression(node)) return calledName(node).startsWith("canManage");
  return ts.isBindingElement(node) && ts.isObjectBindingPattern(node.parent) && (node.propertyName ?? node.name).getText().replace(/["']/g, "") === "role";
}

const locks = (node: ts.Node): boolean => ts.isCallExpression(node) && calledName(node) === "lockMembers";

const has = (node: ts.Node, test: (n: ts.Node) => boolean): boolean => test(node) || (ts.forEachChild(node, (child) => has(child, test) || undefined) ?? false);

/** Every top-level statement, a `const` one declaration at a time. A null name is one the list could not name. */
const topLevel = (source: ts.SourceFile): { name: string | null; node: ts.Node }[] =>
  source.statements.flatMap((statement): { name: string | null; node: ts.Node }[] => {
    if (ts.isVariableStatement(statement)) {
      return statement.declarationList.declarations.map((d) => ({ name: ts.isIdentifier(d.name) ? d.name.text : null, node: d }));
    }
    const named = ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement);
    return [{ name: named ? (statement.name?.text ?? null) : null, node: statement }];
  });

/** What trusts a role without a lock: the keys to list, and where one has no name. */
function check(file: string, code: string) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const trusting: string[] = [];
  const unnamed: string[] = [];
  for (const { name, node } of topLevel(source)) {
    if (!has(node, trustsARole) || has(node, locks)) continue;
    if (name) trusting.push(`${file}:${name}`);
    else unnamed.push(`${file}, line ${source.getLineAndCharacterOfPosition(node.getStart()).line + 1}`);
  }
  return { trusting, unnamed };
}

describe("a change judges the role read in its transaction", () => {
  it("every function that trusts the request's role is listed, and no entry is left over", () => {
    const found = readdirSync(serverDir, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file))
      .map((file) => check(file, readFileSync(join(serverDir, file), "utf8")));
    const trusting = found.flatMap((f) => f.trusting);
    expect({
      unlisted: trusting.filter((key) => !(key in LISTED)),
      leftOver: Object.keys(LISTED).filter((key) => !trusting.includes(key)),
      unnamed: found.flatMap((f) => f.unnamed),
    }, "a change reads the role with lockMembers or changeSettings (src/server/current-role.ts); delete an entry that is left over").toEqual({ unlisted: [], leftOver: [], unnamed: [] });
  });

  // One planted source per rule, so that each rule has a case only it catches.
  it.each([
    ["a write after canManageTeam(ctx.role)", "export async function act(ctx) { if (!canManageTeam(ctx.role)) return; await db.delete(rows); }"],
    ["a comparison with ctx.role", 'export async function act(ctx) { if (ctx.role !== "owner") return; await db.delete(rows); }'],
    ["a comparison with me.role", 'export async function act(me) { if (me.role === "admin") await db.delete(rows); }'],
    ["a destructured role", 'export async function act(ctx) { const { role } = ctx; if (role === "member") return; await db.delete(rows); }'],
    ["a role destructured under another name", 'export async function act({ role: held }) { if (held !== "member") await db.delete(rows); }'],
    ["a canManage call, whatever its argument", "export async function act(change) { if (canManageTags(change.actorRole)) await db.delete(rows); }"],
    ["a wrapped constant", "export const act = cache(async (ctx) => ctx.role);"],
  ])("catches %s", (_, code) => {
    expect(check("planted.ts", code)).toEqual({ trusting: ["planted.ts:act"], unnamed: [] });
  });

  it.each([
    ["a statement with no name", 'onShutdown(async () => { if (ctx.role === "owner") await db.delete(rows); });'],
    ["a destructuring constant", "export const { role } = await getContext();"],
    ["an unnamed default export", "export default cache(async (ctx) => ctx.role);"],
  ])("fails on %s, which it cannot name", (_, code) => {
    expect(check("planted.ts", `// planted\n${code}`)).toEqual({ trusting: [], unnamed: ["planted.ts, line 2"] });
  });

  it("passes a function that reads the role with lockMembers", () => {
    const code = 'export async function act(ctx) { if (!canManageTeam(ctx.role)) return; await lockMembers(tx, ws, [ctx.user.id], "share"); }';
    expect(check("planted.ts", code)).toEqual({ trusting: [], unnamed: [] });
  });
});
