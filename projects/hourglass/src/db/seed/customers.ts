/**
 * The workspaces production holds besides real sign-ups: the three customers, a twin of each customer persona's
 * workspace, the testing sandboxes and the deploy smoke's own workspace. Emails match docs/personas.md. Every email
 * ends `.test`, so no real person can own one (production refuses `.test` sign-ups and invites, CLK-125).
 */
import { BRIGHTLINE_STUDIO, color, DEMO_CO, KESTREL_ACCOUNTING, NOMAD_DEV, slug } from "./specs";
import type { ClientSpec, MemberSpec, ProjectSpec, TagSpec, WorkspaceSpec } from "./types";

/** Frozen: the workspace and user ids of every spec derive from it, and the ids already written to production must keep matching. */
export const CUSTOMER_SEED = "customers-v1";
export const SMOKE_LOGIN_EMAIL = "smoke@sandbox.hourglass.test";
const SANDBOX_DOMAIN = "sandbox.hourglass.test";

type Twin = { key: string; name: string; weeks: number; emails: Readonly<Record<string, string>> };

/** A copy of `spec` that keeps its clients, projects, tags and work patterns, and moves every member to a sandbox address. */
export function twinOf(spec: WorkspaceSpec, t: Twin): WorkspaceSpec {
  const members = spec.members.map((m) => ({ ...m, email: t.emails[m.key] ?? `${m.key}.${t.key}@${SANDBOX_DOMAIN}` }));
  return { ...spec, key: t.key, name: t.name, weeks: t.weeks, members };
}

const STUDIO_TWIN = twinOf(BRIGHTLINE_STUDIO, {
  key: "studio-twin",
  name: "Studio Twin",
  weeks: 2,
  emails: { owner: `agency-owner@${SANDBOX_DOMAIN}`, requester: `requester@${SANDBOX_DOMAIN}` },
});

const FREELANCE_TWIN: WorkspaceSpec = (() => {
  const twin = twinOf(NOMAD_DEV, { key: "freelance-twin", name: "Freelance Twin", weeks: 2, emails: { dev: `freelancer@${SANDBOX_DOMAIN}` } });
  const travel = [{ startDaysAgo: 10, days: 5, timeZone: "Europe/Lisbon" }];
  return { ...twin, members: twin.members.map((m) => ({ ...m, travel })) };
})();

const ACCOUNTING_TWIN = twinOf(KESTREL_ACCOUNTING, { key: "accounting-twin", name: "Accounting Twin", weeks: 2, emails: { admin: `admin@${SANDBOX_DOMAIN}` } });

export const TWIN_SPECS: readonly WorkspaceSpec[] = [STUDIO_TWIN, FREELANCE_TWIN, ACCOUNTING_TWIN];

type Shape = { clients: string[]; projects: [client: string, name: string][]; tags: string[] };

function shape(s: Shape): Pick<WorkspaceSpec, "clients" | "projects" | "tags"> {
  const clients: ClientSpec[] = s.clients.map((name) => ({ key: slug(name), name }));
  const projects: ProjectSpec[] = s.projects.map(([client, name], i) => ({
    key: slug(`${client}-${name}`),
    name,
    clientKey: slug(client),
    color: color(i),
    billableByDefault: i % 3 !== 2,
    descriptions: [`${name}: planning`, `${name}: build`, `${name}: review`, `${name}: follow-up`],
  }));
  const tags: TagSpec[] = s.tags.map((name) => ({ key: slug(name), name }));
  return { clients, projects, tags };
}

const owner = (key: string, name: string, email: string, timeZone: string, more: Partial<MemberSpec> = {}): MemberSpec => ({ key, name, email, role: "owner", timeZone, ...more });
const nobody = (key: string, name: string, timeZone: string, pattern: MemberSpec["pattern"]): MemberSpec => ({
  key,
  name,
  email: `${key}@power-user.${SANDBOX_DOMAIN}`,
  role: "member",
  timeZone,
  hasLogin: false,
  pattern,
});

const POWER_USER: WorkspaceSpec = {
  key: "power-user-sandbox",
  name: "Power User Sandbox",
  weeks: 12,
  members: [
    owner("power", "Pat Power", `power@${SANDBOX_DOMAIN}`, "America/Los_Angeles", { pattern: { workdays: [0, 1, 2, 3, 4, 5, 6], entriesPerDay: [6, 8], fill: [0.85, 0.97], vacationBlocks: 1 } }),
    nobody("quinn", "Quinn Batch", "Europe/Berlin", { entriesPerDay: [7, 8], fill: [0.85, 0.97], vacationBlocks: 1 }),
    nobody("riley", "Riley Bulk", "Asia/Kolkata", { entriesPerDay: [7, 8], fill: [0.85, 0.97], vacationBlocks: 1, startHour: 10, endHour: 19, lunchHour: 13.25 }),
  ],
  ...shape({
    clients: ["Orbit Logistics", "Prism Media", "Quartz Energy", "Raven Retail"],
    projects: [
      ["Orbit Logistics", "Routing engine"], ["Orbit Logistics", "Driver app"], ["Prism Media", "Editorial tools"], ["Prism Media", "Ad server"],
      ["Quartz Energy", "Meter data"], ["Quartz Energy", "Billing portal"], ["Raven Retail", "Storefront"], ["Raven Retail", "Loyalty program"],
    ],
    tags: ["meeting", "bug", "feature", "review", "planning", "support"],
  }),
};

const BREAKER: WorkspaceSpec = {
  key: "breaker-sandbox",
  name: "Breaker Sandbox",
  weeks: 2,
  members: [owner("breaker", "Brea Ker", `breaker@${SANDBOX_DOMAIN}`, "UTC")],
  ...shape({ clients: ["Fragile Goods", "Glass Works"], projects: [["Fragile Goods", "Stress test"], ["Fragile Goods", "Edge cases"], ["Glass Works", "Break me"]], tags: ["chaos", "retest"] }),
};

const NEWCOMER: WorkspaceSpec = {
  key: "newcomer",
  name: "Newcomer",
  weeks: 0,
  members: [owner("newcomer", "Nia Newcomer", `newcomer@${SANDBOX_DOMAIN}`, "America/New_York")],
  clients: [],
  projects: [],
  tags: [],
};

const alphaBeta = (letter: "Alpha" | "Beta", email: string, zone: string): WorkspaceSpec => ({
  key: `sandbox-${letter.toLowerCase()}`,
  name: `Sandbox ${letter}`,
  weeks: 1,
  members: [owner("owner", `${letter} Owner`, email, zone)],
  ...shape({
    clients: [`${letter} Client One`, `${letter} Client Two`],
    projects: [[`${letter} Client One`, `${letter} Project A`], [`${letter} Client One`, `${letter} Project B`], [`${letter} Client Two`, `${letter} Project C`]],
    tags: [`${letter.toLowerCase()}-tag`],
  }),
});

export const SANDBOX_SPECS: readonly WorkspaceSpec[] = [
  POWER_USER,
  BREAKER,
  NEWCOMER,
  alphaBeta("Alpha", `security-a@${SANDBOX_DOMAIN}`, "Europe/London"),
  alphaBeta("Beta", `security-b@${SANDBOX_DOMAIN}`, "Asia/Tokyo"),
];

/** The deploy smoke signs in here: a service login with its own secret, in a workspace no client persona knows about. */
export const DEPLOY_SMOKE: WorkspaceSpec = {
  key: "deploy-smoke",
  name: "Deploy Smoke",
  weeks: 0,
  members: [owner("smoke", "Deploy Smoke", SMOKE_LOGIN_EMAIL, "UTC", { passwordKey: "smoke" })],
  clients: [],
  projects: [],
  tags: [],
};

/** Everything the production seed writes: 12 workspaces. */
export const PRODUCTION_SPECS: readonly WorkspaceSpec[] = [BRIGHTLINE_STUDIO, NOMAD_DEV, KESTREL_ACCOUNTING, ...TWIN_SPECS, ...SANDBOX_SPECS, DEPLOY_SMOKE];

/** What `pnpm db:seed` loads into development: Demo Co plus everything production gets, so production bugs reproduce locally. */
export const DEV_SPECS: readonly WorkspaceSpec[] = [DEMO_CO, ...PRODUCTION_SPECS];
