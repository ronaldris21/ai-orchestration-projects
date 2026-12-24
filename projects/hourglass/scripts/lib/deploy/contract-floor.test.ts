// CLK-361: which versions the database still supports, against a throwaway git repo with planted journals and
// headers. Nothing here reads a real database, the real records or docker.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Contract, choiceWithin, contractsAt, databaseContracts, releaseRefusal, unmetContract } from "./contract-floor";
import { type DeployRecord, namedNote, rollbackChoice } from "./history";

let repo = "";
/** v0 has 0013 only; R1 adds the expand 0014; R2 the contract 0015 (needs 0014); R3 the contract 0016 (needs 0015). */
const sha: Record<"v0" | "R1" | "R2" | "R3", string> = { v0: "", R1: "", R2: "", R3: "" };

const git = (...args: string[]) =>
  execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t@hourglass.test", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
const file = (path: string, text: string) => writeFileSync(join(repo, path), text);
const tags: string[] = [];

/** One more migration, committed. */
function commit(tag: string, sql: string): string {
  tags.push(tag);
  file(`drizzle/${tag}.sql`, sql);
  file("drizzle/meta/_journal.json", JSON.stringify({ version: "7", dialect: "postgresql", entries: tags.map((t, idx) => ({ idx, tag: t })) }));
  git("add", "-A");
  git("commit", "-q", "-m", tag);
  return git("rev-parse", "HEAD");
}

/** A commit on a side branch off R2 with `damage` applied, so the release commits stay whole. */
function broken(name: string, damage: () => void): string {
  git("checkout", "-q", "-b", name, sha.R2);
  damage();
  git("add", "-A");
  git("commit", "-q", "-m", name);
  const at = git("rev-parse", "HEAD");
  git("checkout", "-q", "main");
  return at;
}

beforeAll(() => {
  repo = mkdtempSync(join(tmpdir(), "hourglass-floor-"));
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  mkdirSync(join(repo, "drizzle", "meta"), { recursive: true });
  file("package.json", JSON.stringify({ name: "hourglass" }));
  sha.v0 = commit("0013_currency_changes", "CREATE TABLE a (id int);\n");
  sha.R1 = commit("0014_expand", "ALTER TABLE a ADD COLUMN b text;\n");
  sha.R2 = commit("0015_required", "-- contract: CLK-48 expands-in: 0014_expand\nALTER TABLE a ALTER COLUMN b SET NOT NULL;\n");
  sha.R3 = commit("0016_drop", "-- contract: CLK-99 expands-in: 0015_required.sql\nALTER TABLE a DROP COLUMN id;\n");
});

afterAll(() => rmSync(repo, { recursive: true, force: true }));

const E: Contract = { tag: "0015_required", ticket: "CLK-48", expandsIn: "0014_expand" };
const F: Contract = { tag: "0016_drop", ticket: "CLK-99", expandsIn: "0015_required" };

describe("contractsAt", () => {
  it("lists the contracts among the first `recorded` entries; one that is on main but not recorded doesn't count", () => {
    expect(contractsAt(sha.R3, 1, repo)).toEqual([]);
    expect(contractsAt(sha.R3, 2, repo)).toEqual([]);
    expect(contractsAt(sha.R3, 3, repo)).toEqual([E]);
    expect(contractsAt(sha.R3, 4, repo)).toEqual([E, F]);
    expect(contractsAt(sha.R3, null, repo)).toEqual([E, F]);
  });

  it("refuses more recorded migrations than the journal has", () => {
    expect(() => contractsAt(sha.R1, 3, repo)).toThrow(/records 3 migrations, .* has 2/);
  });

  it.each([
    ["git can't read the ref", () => "origin/nothing", /./],
    ["the journal is missing", () => broken("no-journal", () => rmSync(join(repo, "drizzle/meta/_journal.json"))), /_journal\.json/],
    ["the journal is not JSON", () => broken("bad-json", () => file("drizzle/meta/_journal.json", "{")), /./],
    ["the journal has no entries list", () => broken("no-list", () => file("drizzle/meta/_journal.json", "{}")), /not a drizzle journal/],
    ["a migration can't be read", () => broken("no-sql", () => rmSync(join(repo, "drizzle/0014_expand.sql"))), /0014_expand/],
    ["a header can't be read", () => broken("bad-header", () => file("drizzle/0015_required.sql", "-- contract: CLK-48\nSELECT 1;\n")), /header/],
  ])("refuses when %s", (name, at, message) => {
    const ref = at();
    expect(() => contractsAt(ref, null, repo), name).toThrow(message);
  });
});

describe("unmetContract", () => {
  it("after the first contract the expand's release still fits and the one before doesn't; after the second, only the contract's", () => {
    expect(unmetContract(sha.R1, [E], repo)).toBeNull();
    expect(unmetContract(sha.v0, [E], repo)).toEqual(E);
    expect(unmetContract(sha.R2, [E, F], repo)).toBeNull();
    expect(unmetContract(sha.R1.slice(0, 12), [E, F], repo)).toEqual(F);
  });

  it("refuses a version whose journal can't be read, and reads nothing with no contract", () => {
    expect(() => unmetContract("0".repeat(40), [E], repo)).toThrow();
    expect(unmetContract("0".repeat(40), [], repo)).toBeNull();
  });
});

const at = (day: number) => `2026-12-${String(day).padStart(2, "0")}T10:00:00.000Z`;
const deployed = (day: number, commit: string, prev = ""): DeployRecord => ({ time: at(day), action: "deploy", sha: commit, result: "ok", durationS: 60, prevSha: prev, failedStep: "", note: "", branch: "main" });
/** v0, R1 and R2, deployed in that order. */
const history = (): DeployRecord[] => [deployed(1, sha.v0), deployed(2, sha.R1, sha.v0), deployed(3, sha.R2, sha.R1)];
const all = () => true;
const on = (current: string) => ({ current: current.slice(0, 12), reason: "" });
const down = { current: "", reason: "docker hung" };
const tag = (commit: string) => commit.slice(0, 12);
const oldestR1 = () => `Oldest version allowed: ${tag(sha.R1)}, deployed 2026-12-02 10:00 UTC.`;
const refusal = (choice: ReturnType<typeof rollbackChoice>) => ("refuse" in choice ? choice.refuse : `not refused: ${choice.target}`);

/** Every version a refusal offers. */
const offered = (text: string) => [...text.matchAll(/--to ([0-9a-f]{12})/g)].map((m) => m[1]!);
const expectAllFit = (text: string, contracts: Contract[]) => {
  for (const version of offered(text)) expect(unmetContract(version, contracts, repo), `offered ${version}: ${text}`).toBeNull();
};

describe("choiceWithin: a rollback keeps to the versions the database supports", () => {
  const within = (records: DeployRecord[], running: typeof down, to?: string, contracts = [E], eligible: (s: string) => boolean = all) =>
    choiceWithin(contracts, records, running, to, eligible, repo);

  it("takes the version with the expand, plain and named", () => {
    expect(within(history(), on(sha.R2))).toMatchObject({ target: sha.R1 });
    expect(within(history(), on(sha.R2), tag(sha.R1))).toMatchObject({ target: sha.R1 });
  });

  it.each([
    // The version before the last good deploy is v0 again, so a plain rollback would take it from R2.
    ["a plain rollback", () => [deployed(1, sha.v0), deployed(2, sha.R1, sha.v0), deployed(3, sha.v0, sha.R1), deployed(4, sha.R2, sha.v0)], () => undefined],
    ["--to", history, () => tag(sha.v0)],
  ])("%s to a version without the expand is refused, naming the migration and the oldest version allowed", (name, records, to) => {
    expect(refusal(within(records(), on(sha.R2), to())), name).toBe(
      `\`0015_required\` (CLK-48) is in the production database and needs a version with \`0014_expand\`; ${tag(sha.v0)} doesn't have it. Nothing was changed. ${oldestR1()}`,
    );
  });

  it("after the second contract the expand's release is refused too", () => {
    expect(refusal(within(history(), on(sha.R2), undefined, [E, F]))).toContain(`needs a version with \`0015_required\`; ${tag(sha.R1)} doesn't have it.`);
  });

  it("says the database only may have a contract counted without its answer", () => {
    expect(refusal(within(history(), on(sha.R1), undefined, [{ ...E, assumed: true }]))).toContain("`0015_required` (CLK-48) may be in the production database");
  });

  it("says to fix forward when no earlier version fits, and offers none", () => {
    for (const choice of [within(history().slice(0, 2), on(sha.R1)), within(history().slice(0, 2), on(sha.R1), tag(sha.v0))]) {
      expect(refusal(choice)).toMatch(/Nothing was changed\. No earlier version works with this database: fix forward\.$/);
      expect(refusal(choice)).not.toContain("--to");
    }
  });

  it("with only the running version fitting, a rollback that already has nothing to take also says to fix forward", () => {
    const text = refusal(within([deployed(3, sha.R2)], on(sha.R2)));
    expect(text).toMatch(/^nothing to roll back to.*No earlier version works with this database: fix forward\.$/);
    expect(text).not.toContain("<sha12>");
  });

  it("says to fix forward, not to name the running version, after production was rolled back to the oldest one that fits", () => {
    const back = [...history(), { ...deployed(4, sha.R1, sha.R2), action: "rollback" as const }];
    const text = refusal(within(back, on(sha.R1), tag(sha.v0)));
    expect(text).toMatch(/Nothing was changed\. No earlier version works with this database: fix forward\.$/);
  });

  it("lists only fitting versions when a --to moved production", () => {
    const moved = [...history(), { ...deployed(4, sha.R2, sha.R2), action: "rollback" as const, note: namedNote("op", "x") }];
    const text = refusal(within(moved, on(sha.R2)));
    expect(offered(text)).toEqual([tag(sha.R1)]);
    expectAllFit(text, [E]);
  });

  it("lists only fitting versions for a --to it can't take", () => {
    const text = refusal(within(history(), on(sha.R2), "abcabcabcabc"));
    expect(offered(text).length).toBe(0);
    expect(text).toContain("It would accept:");
    expect(text).toContain(tag(sha.R1));
    expect(text).not.toContain(tag(sha.v0));
  });

  it("offers no restart on a version the database doesn't support when production can't be read", () => {
    const lastServedV0 = [deployed(1, sha.R1), deployed(2, sha.v0, sha.R1)];
    const text = refusal(within(lastServedV0, down));
    expect(text).toMatch(/^cannot tell what production runs: docker hung\. Nothing was changed\./);
    expect(offered(text)).toEqual([]);
    expect(refusal(within(history(), down))).toContain(`--to ${tag(sha.R2)}`);
    expect(refusal(within([deployed(1, sha.v0)], down))).toMatch(/fix forward\.$/);
  });

  it("takes a target that fits without reading the older versions", () => {
    const records = [deployed(1, "0".repeat(40)), ...history().slice(1)];
    expect(within(records, on(sha.R2))).toMatchObject({ target: sha.R1 });
    expect(within(records, on(sha.R2), tag(sha.R1))).toMatchObject({ target: sha.R1 });
  });

  it("names as the oldest version allowed one that has an image", () => {
    const records = [...history(), deployed(4, sha.R3, sha.R2)];
    const imaged = (s: string) => s !== sha.R1;
    const text = refusal(choiceWithin([E], records, on(sha.R3), tag(sha.v0), all, repo, imaged));
    expect(text).toMatch(new RegExp(`Oldest version allowed: ${tag(sha.R2)}, deployed 2026-12-03 10:00 UTC\\.$`));
  });

  it("gives rollbackChoice's own answer with no contract, and reads no version", () => {
    const records = [deployed(1, "a".repeat(40)), deployed(2, "b".repeat(40), "a".repeat(40))];
    for (const [running, to] of [["b".repeat(40), undefined], ["a".repeat(40), undefined], ["", undefined], ["b".repeat(40), "abcabcabcabc"]] as const) {
      const read = running ? on(running) : down;
      expect(choiceWithin([], records, read, to, all, repo)).toEqual(rollbackChoice(records, read, to, all));
    }
  });
});

describe("releaseRefusal: a production deploy, before anything changes", () => {
  const ask = (release: string, running: string, more: Partial<Parameters<typeof releaseRefusal>[0]> = {}) =>
    releaseRefusal({ release, running: running.slice(0, 12), firstDeploy: false, records: history(), eligible: all, root: repo, ...more });

  it("goes on while the running version has every expand the release's contracts need", () => {
    expect(ask(sha.R2, sha.R1)).toBeNull();
    expect(ask(sha.R3, sha.R2)).toBeNull();
    expect(ask(sha.R1, sha.v0), "a release with no contract").toBeNull();
  });

  it("refuses the release while the version before the expand runs, ending with the rollback that puts a fitting one back", () => {
    expect(ask(sha.R2, sha.v0)).toBe(
      `\`0015_required\` (CLK-48) is in this release and needs a running version with \`0014_expand\`; ${tag(sha.v0)} doesn't have it. Nothing was changed. ` +
        `First put back a version that fits it: pnpm run pipeline rollback --env production --to ${tag(sha.R2)}`,
    );
    expect(ask(sha.R2, sha.v0, { eligible: (s) => s !== sha.R2 })).toMatch(new RegExp(`--to ${tag(sha.R1)}$`));
  });

  it("says to fix forward when no deployed version fits the release", () => {
    expect(ask(sha.R2, sha.v0, { records: [deployed(1, sha.v0)] })).toMatch(/Nothing was changed\. No deployed version fits this release: fix forward\.$/);
  });

  it("is skipped on a declared first production deploy only", () => {
    expect(ask("origin/nothing", "", { firstDeploy: true })).toBeNull();
    expect(ask(sha.R2, "")).toMatch(/cannot tell what production runs.*Nothing was changed/);
    expect(ask(sha.R2, sha.v0, { firstDeploy: true }), "a running version is checked all the same").toContain("0014_expand");
  });

  it("refuses when the running commit or the release can't be read", () => {
    expect(() => ask(sha.R2, "0".repeat(40))).toThrow();
    expect(() => ask("origin/nothing", sha.R1)).toThrow();
  });
});

describe("databaseContracts: what the production database says", () => {
  const facts = (answer: () => number) => async () => ({ tables: 1, recorded: answer() });
  const read = (answer: () => number, said: string[] = []) => databaseContracts("postgres://x", sha.R3, history(), (m) => said.push(m), { root: repo, facts: facts(answer) });
  const throwing = (err: Error) => () => {
    throw err;
  };

  it("counts the migrations the database records", async () => {
    await expect(read(() => 3)).resolves.toEqual([E]);
  });

  it("refuses a database that answers with no migrations", async () => {
    await expect(read(() => 0)).rejects.toThrow(/records no migrations/);
  });

  it("refuses a database that answers with an error", async () => {
    const answered = Object.assign(Object.create(postgres.PostgresError.prototype) as Error, { message: "permission denied for schema drizzle" });
    await expect(read(throwing(answered))).rejects.toThrow(/answers and its migrations can't be read: permission denied/);
  });

  const serverSays = (code: string) => Object.assign(Object.create(postgres.PostgresError.prototype) as Error, { code, message: `server says ${code}` });

  it.each(["57P01", "57P02", "57P03", "53300"])("counts main when the server is up and can't serve (%s)", async (code) => {
    await expect(read(throwing(serverSays(code)))).resolves.toEqual([{ ...E, assumed: true }, { ...F, assumed: true }]);
  });

  it.each(["28P01", "42501"])("still refuses any other answer of the server (%s)", async (code) => {
    await expect(read(throwing(serverSays(code)))).rejects.toThrow(`answers and its migrations can't be read: server says ${code}`);
  });

  it("counts every migration of main when nothing answers, and says so", async () => {
    const said: string[] = [];
    await expect(read(throwing(new Error("connect ECONNREFUSED")), said)).resolves.toEqual([{ ...E, assumed: true }, { ...F, assumed: true }]);
    expect(said).toEqual([`the database does not answer, so every migration on ${sha.R3} is counted`]);
  });

  const unanswered = (ref: string, records: DeployRecord[]) =>
    databaseContracts("postgres://x", ref, records, () => {}, { root: repo, facts: facts(throwing(new Error("no answer"))) });

  // R1 as origin/main lists no contract at all, though production ran the release that has one.
  it.each([
    ["a good deploy", () => [deployed(1, sha.R1), deployed(2, sha.R2)]],
    ["a deploy that failed once it could migrate", () => [deployed(1, sha.R1), { ...deployed(2, sha.R2), result: "failed" as const, failedStep: "prod" }]],
  ])("with no answer, refuses when origin/main lacks the newest release of %s", async (_, records) => {
    await expect(unanswered(sha.R1, records())).rejects.toThrow(`production was deployed with ${tag(sha.R2)}, which ${sha.R1} doesn't have: git fetch origin`);
  });

  it("with no answer, a deploy that never reached production's database doesn't count, nor an older one", async () => {
    const records = [deployed(1, sha.R2), deployed(2, sha.R1), { ...deployed(3, sha.R3), result: "failed" as const, failedStep: "build" }];
    await expect(unanswered(sha.R1, records)).resolves.toEqual([]);
  });

  it("finds that nothing answers on a closed port", async () => {
    await expect(databaseContracts("postgres://u:p@127.0.0.1:1/x", sha.R2, history().slice(0, 2), () => {}, { root: repo })).resolves.toEqual([{ ...E, assumed: true }]);
  });
});
