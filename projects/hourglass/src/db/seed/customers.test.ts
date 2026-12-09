import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { customerWorkspace } from "../../../scripts/hg/policy";
import { parsePersonas } from "../../../scripts/hg/personas";
import { isReservedTestEmail } from "@/server/reserved-email";
import { BRIGHTLINE_STUDIO, DEMO_CO } from "./specs";
import { CUSTOMER_SEED, DEPLOY_SMOKE, DEV_SPECS, PRODUCTION_SPECS, SANDBOX_SPECS, SMOKE_LOGIN_EMAIL, TWIN_SPECS } from "./customers";
import { generateWorkspace, generateWorkspaces, validateSeedSpecs } from "./generate";

const NOW = new Date("2026-12-09T15:00:00Z");
const bySpec = (key: string) => {
  const s = PRODUCTION_SPECS.find((x) => x.key === key);
  if (!s) throw new Error(`no spec ${key}`);
  return s;
};
const logins = (key: string) => bySpec(key).members.filter((m) => m.hasLogin !== false);

describe("PRODUCTION_SPECS", () => {
  it("holds 12 specs: 3 customers, 3 twins, 5 sandboxes and Deploy Smoke", () => {
    expect(PRODUCTION_SPECS.map((s) => s.key)).toEqual([
      "brightline-studio", "nomad-dev", "kestrel-accounting",
      "studio-twin", "freelance-twin", "accounting-twin",
      "power-user-sandbox", "breaker-sandbox", "newcomer", "sandbox-alpha", "sandbox-beta",
      "deploy-smoke",
    ]);
    expect(TWIN_SPECS).toHaveLength(3);
    expect(SANDBOX_SPECS).toHaveLength(5);
    expect(DEV_SPECS).toEqual([DEMO_CO, ...PRODUCTION_SPECS]);
    expect(validateSeedSpecs(DEV_SPECS)).toEqual([]);
  });

  it("every email ends .test, and none of them can be signed up for in production", () => {
    for (const s of PRODUCTION_SPECS) for (const m of s.members) {
      expect(m.email, m.email).toMatch(/\.test$/);
      expect(isReservedTestEmail(m.email), m.email).toBe(true);
    }
  });

  it("twin, sandbox and Deploy Smoke names are not customer workspaces; the 3 customers are", () => {
    for (const s of [...TWIN_SPECS, ...SANDBOX_SPECS, DEPLOY_SMOKE]) expect(customerWorkspace(s.name), s.name).toBeNull();
    expect(PRODUCTION_SPECS.slice(0, 3).map((s) => customerWorkspace(s.name))).toEqual(["Brightline", "Nomad", "Kestrel"]);
  });

  it("twins keep their customer's shape with sandbox logins", () => {
    const shape = (key: string) => {
      const s = bySpec(key);
      return { members: s.members.length, noLogin: s.members.filter((m) => m.hasLogin === false).length, clients: s.clients.length, projects: s.projects.length, weeks: s.weeks };
    };
    expect(shape("studio-twin")).toEqual({ members: 5, noLogin: 3, clients: 4, projects: 8, weeks: 2 });
    expect(shape("freelance-twin")).toEqual({ members: 1, noLogin: 0, clients: 4, projects: 6, weeks: 2 });
    expect(shape("accounting-twin")).toMatchObject({ members: 4, noLogin: 2, weeks: 2 });
    expect(bySpec("accounting-twin").clients).toHaveLength(10);
    expect(logins("studio-twin").map((m) => [m.email, m.role])).toEqual([["agency-owner@sandbox.hourglass.test", "owner"], ["requester@sandbox.hourglass.test", "member"]]);
    expect(logins("freelance-twin").map((m) => [m.email, m.role])).toEqual([["freelancer@sandbox.hourglass.test", "owner"]]);
    expect(logins("accounting-twin").map((m) => [m.email, m.role])).toEqual([["admin@sandbox.hourglass.test", "admin"]]);
    expect(bySpec("accounting-twin").members.find((m) => m.role === "owner")?.hasLogin).toBe(false);
    for (const s of TWIN_SPECS) for (const m of s.members) expect(m.email).toMatch(/@sandbox\.hourglass\.test$/);
    const lisbon = bySpec("freelance-twin").members[0]?.travel ?? [];
    expect(lisbon.length).toBeGreaterThan(0);
    for (const t of lisbon) expect(t.startDaysAgo).toBeLessThanOrEqual(13);
  });

  it("sandboxes: one owner login each, Newcomer is empty, Alpha and Beta are small", () => {
    expect(logins("power-user-sandbox").map((m) => m.email)).toEqual(["power@sandbox.hourglass.test"]);
    expect(bySpec("power-user-sandbox")).toMatchObject({ weeks: 12 });
    expect(bySpec("breaker-sandbox")).toMatchObject({ weeks: 2 });
    expect(logins("breaker-sandbox").map((m) => m.email)).toEqual(["breaker@sandbox.hourglass.test"]);
    expect(bySpec("newcomer")).toMatchObject({ weeks: 0, clients: [], projects: [], tags: [] });
    expect(logins("newcomer").map((m) => m.email)).toEqual(["newcomer@sandbox.hourglass.test"]);
    for (const [key, email] of [["sandbox-alpha", "security-a@sandbox.hourglass.test"], ["sandbox-beta", "security-b@sandbox.hourglass.test"]] as const) {
      expect(bySpec(key)).toMatchObject({ weeks: 1 });
      expect(bySpec(key).clients).toHaveLength(2);
      expect(bySpec(key).projects).toHaveLength(3);
      expect(logins(key).map((m) => m.email)).toEqual([email]);
    }
  });

  it("Deploy Smoke has one owner whose password is the smoke secret, and no data; no other spec uses passwordKey", () => {
    expect(SMOKE_LOGIN_EMAIL).toBe("smoke@sandbox.hourglass.test");
    expect(DEPLOY_SMOKE).toMatchObject({ key: "deploy-smoke", name: "Deploy Smoke", weeks: 0, clients: [], projects: [], tags: [] });
    expect(DEPLOY_SMOKE.members).toHaveLength(1);
    expect(DEPLOY_SMOKE.members[0]).toMatchObject({ email: SMOKE_LOGIN_EMAIL, role: "owner", passwordKey: "smoke" });
    const keyed = PRODUCTION_SPECS.flatMap((s) => s.members.filter((m) => m.passwordKey !== undefined).map((m) => `${s.key}/${m.key}`));
    expect(keyed).toEqual(["deploy-smoke/smoke"]);
  });

  it("Power User Sandbox holds 1,400 to 1,600 entries in total", () => {
    const n = generateWorkspace(bySpec("power-user-sandbox"), { seed: CUSTOMER_SEED, now: NOW }).entries.length;
    expect(n).toBeGreaterThanOrEqual(1400);
    expect(n).toBeLessThanOrEqual(1600);
  });

  it("Brightline's last full week is between 120 and 200 hours", () => {
    const g = generateWorkspace(BRIGHTLINE_STUDIO, { seed: CUSTOMER_SEED, now: NOW });
    const today = Date.UTC(2026, 11, 9);
    const dow = new Date(today).getUTCDay();
    const monday = today - (((dow + 6) % 7) + 7) * 86_400_000;
    const seconds = g.entries.filter((e) => e.startedAt.getTime() >= monday && e.startedAt.getTime() < monday + 7 * 86_400_000).reduce((s, e) => s + e.durationSeconds, 0);
    expect(seconds / 3600).toBeGreaterThanOrEqual(120);
    expect(seconds / 3600).toBeLessThanOrEqual(200);
  });
});

describe("generated ownership ids", () => {
  const ids = (now: Date) =>
    Object.fromEntries(generateWorkspaces(PRODUCTION_SPECS, { seed: CUSTOMER_SEED, now }).map((g) => [g.key, [g.workspace.id, ...g.users.map((u) => u.id)]]));

  it("match the committed snapshot and do not depend on now", async () => {
    expect(CUSTOMER_SEED).toBe("customers-v1");
    const a = ids(NOW);
    expect(ids(new Date("2027-03-01T08:00:00Z"))).toEqual(a);
    await expect(`${JSON.stringify(a, null, 2)}\n`).toMatchFileSnapshot("./__snapshots__/customer-ids.json");
  });
});

describe("docs/personas.md", () => {
  const doc = readFileSync(join(import.meta.dirname, "../../../docs/personas.md"), "utf8");
  const [main = "", service = ""] = doc.split(/^## Service logins/m);
  const rows = (text: string) =>
    text.split("\n").flatMap((line) => {
      const cells = line.split("|").map((c) => c.trim());
      const email = cells.map((c) => /^`([^`@\s]+@[^`\s]+)`$/.exec(c)?.[1]).find(Boolean);
      const at = email ? cells.findIndex((c) => c === `\`${email}\``) : -1;
      return email ? [{ email, workspace: cells[at + 1] ?? "", role: cells[at + 2] ?? "" }] : [];
    });

  it("lists every persona login of PRODUCTION_SPECS with its workspace and role, and nothing else", () => {
    const expected = PRODUCTION_SPECS.flatMap((s) => s.members.filter((m) => m.hasLogin !== false && m.passwordKey === undefined).map((m) => ({ email: m.email, workspace: s.name, role: m.role })));
    const sort = <T extends { email: string }>(xs: T[]) => [...xs].sort((a, b) => a.email.localeCompare(b.email));
    expect(sort(rows(main))).toEqual(sort(expected));
  });

  it("lists the smoke login only under Service logins, and parsePersonas does not return it", () => {
    expect(main).not.toContain(SMOKE_LOGIN_EMAIL);
    expect(rows(service).map((r) => r.email)).toEqual([SMOKE_LOGIN_EMAIL]);
    expect(service).toMatch(/not for client agents/i);
    expect(parsePersonas(doc).map((p) => p.email)).not.toContain(SMOKE_LOGIN_EMAIL);
    expect(doc).not.toMatch(/only the pipeline and the owner hold/i);
    expect(doc).not.toMatch(/^\*\*Status:\*\* planned/m);
  });
});
