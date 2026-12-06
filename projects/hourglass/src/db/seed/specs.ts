/**
 * Workspace specs for the dev and customer seeds. Plain data in the generator's spec format, so CLK-18 can use them
 * as they are (or extend them). Emails match docs/personas.md. Customer names come from docs/vision.md.
 *
 * Time zones are spread on purpose: totals, "Today" and week boundaries are the first things to go wrong across zones.
 */
import type { ClientSpec, MemberSpec, ProjectSpec, TagSpec, WorkspaceSpec } from "./types";

const COLORS = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6", "#ec4899", "#14b8a6", "#f97316", "#6366f1", "#84cc16", "#06b6d4", "#a855f7"];
const color = (i: number): string => COLORS[i % COLORS.length];

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const client = (name: string): ClientSpec => ({ key: slug(name), name });
const tag = (name: string, weight = 1): TagSpec => ({ key: slug(name), name, weight });

// ---------------------------------------------------------------------------------------------------------------------
// Demo Co: the development workspace (`pnpm db:seed`). 6 members, 4 clients, 10 projects, 6 tags, 8 weeks.
// ---------------------------------------------------------------------------------------------------------------------

const demoProjects: ProjectSpec[] = [
  { key: "acme-website", name: "Website redesign", clientKey: "acme-rockets", billableByDefault: true, weight: 3, descriptions: ["Homepage wireframes", "Responsive nav", "Pricing page copy review", "Hero illustration handoff", "Accessibility pass", "Launch checklist"] },
  { key: "acme-app", name: "Mobile app", clientKey: "acme-rockets", billableByDefault: true, weight: 2, descriptions: ["Onboarding flow", "Push notification spec", "Crash triage", "Store listing assets", "API contract with backend"] },
  { key: "bluebird-brand", name: "Brand refresh", clientKey: "bluebird-bakery", billableByDefault: true, weight: 1.5, descriptions: ["Logo variations", "Packaging mockups", "Color palette review", "Brand guidelines draft"] },
  { key: "bluebird-shop", name: "Online shop", clientKey: "bluebird-bakery", billableByDefault: true, weight: 2, descriptions: ["Product page template", "Checkout bug", "Inventory sync", "Shipping rules", "Photo retouching"] },
  { key: "cedar-portal", name: "Client portal", clientKey: "cedar-pine-co", billableByDefault: true, weight: 2.5, descriptions: ["Login and roles", "Document upload", "Invoice list", "Email notifications", "QA round 2"] },
  { key: "cedar-support", name: "Support retainer", clientKey: "cedar-pine-co", billableByDefault: true, weight: 1, descriptions: ["Ticket triage", "Hotfix deploy", "Monthly report", "Dependency updates"] },
  { key: "delta-dashboard", name: "Analytics dashboard", clientKey: "delta-robotics", billableByDefault: true, weight: 2, descriptions: ["Chart components", "Data model review", "Export to CSV", "Performance profiling", "Stakeholder demo prep"] },
  { key: "delta-docs", name: "Docs site", clientKey: "delta-robotics", billableByDefault: false, weight: 1, descriptions: ["API reference pages", "Getting started guide", "Search tuning", "Copy edit"] },
  { key: "internal-ops", name: "Internal ops", clientKey: null, billableByDefault: false, weight: 1.5, descriptions: ["Weekly planning", "Hiring interviews", "Tooling upgrades", "Retro notes", "Expense reports"] },
  { key: "internal-learning", name: "Learning", clientKey: null, billableByDefault: false, weight: 0.5, descriptions: ["Reading group", "Conference talk prep", "Workshop: accessibility"] },
].map((p, i) => ({ ...p, color: color(i) }));

const demoMember = (
  key: string,
  name: string,
  email: string,
  role: MemberSpec["role"],
  timeZone: string,
  extra: Partial<MemberSpec> = {},
): MemberSpec => ({ key, name, email, role, timeZone, ...extra });

export const DEMO_CO: WorkspaceSpec = {
  key: "demo-co",
  name: "Demo Co",
  weeks: 8,
  members: [
    // The demo login. Works a short day on weekends too, so "Yesterday" is never empty.
    demoMember("demo", "Dana Demo", "demo@hourglass.test", "owner", "America/New_York", {
      pattern: { alwaysWorkLastDay: true, evening: { probability: 0.12, startHour: 20, minutes: [30, 90] } },
    }),
    demoMember("priya", "Priya Nair", "priya@demo.hourglass.test", "admin", "Asia/Kolkata", { pattern: { startHour: 10, endHour: 19, lunchHour: 13.25 } }),
    demoMember("hannah", "Hannah Weber", "hannah@demo.hourglass.test", "member", "Europe/Berlin", { projectKeys: ["acme-website", "acme-app", "delta-dashboard", "internal-ops"] }),
    demoMember("tomas", "Tomás Reyes", "tomas@demo.hourglass.test", "member", "America/Bogota", { projectKeys: ["bluebird-brand", "bluebird-shop", "cedar-portal", "internal-learning"] }),
    demoMember("mei", "Mei Tanaka", "mei@demo.hourglass.test", "member", "Pacific/Auckland", { pattern: { startHour: 8.5, endHour: 17, workdays: [1, 2, 3, 4, 5] } }),
    demoMember("sam", "Sam Okafor", "sam@demo.hourglass.test", "member", "Europe/London", { pattern: { workdays: [1, 2, 3, 4] }, projectKeys: ["cedar-portal", "cedar-support", "delta-docs", "internal-ops"] }),
  ],
  clients: ["Acme Rockets", "Bluebird Bakery", "Cedar & Pine Co", "Delta Robotics"].map(client),
  projects: demoProjects,
  tags: [tag("meeting", 2), tag("bug", 1.5), tag("design"), tag("review"), tag("urgent", 0.5), tag("research", 0.7)],
};

// ---------------------------------------------------------------------------------------------------------------------
// The three customers (docs/vision.md). CLK-18 seeds these into production; `pnpm db:seed` also loads them locally.
// ---------------------------------------------------------------------------------------------------------------------

const brightlineClients = ["Harbor Coffee", "Linden Hotel Group", "Quill Books", "Verde Outdoor"].map(client);
const brightlineProjects: ProjectSpec[] = [
  ["Harbor Coffee", "Brand identity", ["Logo exploration", "Brand guidelines", "Packaging dielines", "Moodboard"]],
  ["Harbor Coffee", "Menu and signage", ["Menu board layout", "Window decals", "Print proofs"]],
  ["Linden Hotel Group", "Website redesign", ["Booking flow wireframes", "Room page layouts", "Visual design round 2", "Handoff to dev"]],
  ["Linden Hotel Group", "Social templates", ["Instagram templates", "Story animations", "Seasonal campaign set"]],
  ["Quill Books", "Book cover series", ["Cover concepts", "Typography tests", "Spine and back copy", "Client revisions"]],
  ["Quill Books", "Author site", ["Home page design", "Events page", "Newsletter signup"]],
  ["Verde Outdoor", "Catalog 2027", ["Page layouts", "Photo selects and retouch", "Spec table design", "Proofing"]],
  ["Verde Outdoor", "Trade show kit", ["Banner design", "Booth graphics", "Handout flyer"]],
].map(([clientName, name, descriptions], i) => ({
  key: slug(`${clientName}-${name}`),
  name: name as string,
  clientKey: slug(clientName as string),
  color: color(i),
  billableByDefault: true,
  weight: 1 + (i % 3) * 0.5,
  descriptions: descriptions as string[],
}));

// An agency that bills almost everything: people track most of their day (weeks of roughly 130–170h in total).
const agencyDay = { fill: [0.82, 0.97] } as const;

export const BRIGHTLINE_STUDIO: WorkspaceSpec = {
  key: "brightline-studio",
  name: "Brightline Studio",
  weeks: 6,
  members: [
    { key: "owner", name: "Alex Rivera", email: "owner@brightline.test", role: "owner", timeZone: "America/Chicago", pattern: agencyDay },
    { key: "requester", name: "Jordan Lee", email: "requester@brightline.test", role: "member", timeZone: "America/Chicago", pattern: { ...agencyDay, startHour: 9.5, endHour: 18.5 } },
    { key: "mia", name: "Mia Fontaine", email: "mia@brightline.test", role: "member", timeZone: "America/Chicago", hasLogin: false, pattern: agencyDay },
    { key: "deepak", name: "Deepak Rao", email: "deepak@brightline.test", role: "member", timeZone: "America/Denver", hasLogin: false, pattern: { ...agencyDay, startHour: 8.5, endHour: 17.5 } },
    { key: "lena", name: "Lena Brandt", email: "lena@brightline.test", role: "member", timeZone: "America/Chicago", hasLogin: false, pattern: { ...agencyDay, workdays: [1, 2, 3, 4] } },
  ],
  clients: brightlineClients,
  projects: brightlineProjects,
  tags: [tag("design", 3), tag("revisions", 2), tag("meeting", 1.5), tag("admin", 1)],
};

const nomadClients = ["Ledgerly", "Pinecone Health", "Rowan & Co", "Tidewater Labs"].map(client);
const nomadProjects: ProjectSpec[] = [
  ["Ledgerly", "Invoicing API", ["Webhook retries", "Idempotency keys", "Pagination bug", "OpenAPI cleanup"], true],
  ["Ledgerly", "Reconciliation job", ["Matcher rules", "Nightly batch tuning", "Edge cases with refunds"], true],
  ["Pinecone Health", "Patient intake app", ["Form validation", "Accessibility fixes", "Appointment slots", "Release notes"], true],
  ["Rowan & Co", "Marketing site", ["Next.js upgrade", "Blog templates", "SEO audit fixes", "Contact form spam"], true],
  ["Tidewater Labs", "Sensor dashboard", ["Live chart", "Alert thresholds", "CSV export", "WebSocket reconnect"], true],
  ["Tidewater Labs", "Data pipeline", ["Ingest worker", "Schema migration", "Backfill script"], true],
].map(([clientName, name, descriptions, billable], i) => ({
  key: slug(`${clientName}-${name}`),
  name: name as string,
  clientKey: slug(clientName as string),
  color: color(i + 3),
  billableByDefault: billable as boolean,
  weight: 1 + (i % 2),
  descriptions: descriptions as string[],
}));

export const NOMAD_DEV: WorkspaceSpec = {
  key: "nomad-dev",
  name: "Nomad Dev",
  weeks: 8,
  members: [
    {
      key: "dev",
      name: "Camila Ortega",
      email: "dev@nomad.test",
      role: "owner",
      timeZone: "America/Bogota",
      // Long timer days with some evening work, and one week worked from Lisbon.
      pattern: { startHour: 8, endHour: 18.5, lunchHour: 12.5, entriesPerDay: [4, 8], fill: [0.8, 0.95], timerShare: 0.9, evening: { probability: 0.3, startHour: 20, minutes: [40, 120] } },
      travel: [{ startDaysAgo: 24, days: 7, timeZone: "Europe/Lisbon" }],
    },
  ],
  clients: nomadClients,
  projects: nomadProjects,
  tags: [tag("coding", 3), tag("review", 1), tag("meeting", 1), tag("bugfix", 1.5), tag("devops", 0.8)],
};

const kestrelClients = [
  "Alder Dental", "Bramble Bakery", "Crest Plumbing", "Dune Yoga Studio", "Elm Street Florist",
  "Fable Print Shop", "Granite Fitness", "Hollis Landscaping", "Iris Veterinary", "Juniper Cafe",
].map(client);
const kestrelKinds: Record<string, readonly string[]> = {
  Bookkeeping: ["Bank reconciliation", "Categorize transactions", "Month-end close", "Receipts follow-up", "AR/AP review"],
  Payroll: ["Run payroll", "Payroll tax deposit", "New hire setup", "Quarterly filings"],
  "Tax prep": ["Gather documents", "Draft return", "Sales tax filing", "Client Q&A call"],
};
const kestrelProjects: ProjectSpec[] = kestrelClients.flatMap((c, ci) => {
  // Every client has Bookkeeping; some add Payroll and/or Tax prep.
  const kinds = ["Bookkeeping", ...(ci % 2 === 0 ? ["Payroll"] : []), ...(ci % 3 === 0 ? ["Tax prep"] : [])];
  return kinds.map((kind, ki) => ({
    key: slug(`${c.name}-${kind}`),
    name: kind,
    clientKey: c.key,
    color: color(ci + ki),
    billableByDefault: true,
    weight: kind === "Bookkeeping" ? 2 : 1,
    descriptions: kestrelKinds[kind],
  }));
});

export const KESTREL_ACCOUNTING: WorkspaceSpec = {
  key: "kestrel-accounting",
  name: "Kestrel Accounting",
  weeks: 6,
  members: [
    { key: "founder", name: "Ruth Kestrel", email: "founder@kestrel.test", role: "owner", timeZone: "America/New_York", hasLogin: false, pattern: { startHour: 8, endHour: 16.5 } },
    { key: "admin", name: "Noah Abrams", email: "admin@kestrel.test", role: "admin", timeZone: "America/New_York", pattern: { entriesPerDay: [4, 8] } },
    { key: "ines", name: "Inês Carvalho", email: "ines@kestrel.test", role: "member", timeZone: "America/New_York", hasLogin: false, pattern: { entriesPerDay: [5, 8] } },
    { key: "tobias", name: "Tobias Wren", email: "tobias@kestrel.test", role: "member", timeZone: "America/Chicago", hasLogin: false, pattern: { entriesPerDay: [5, 8], startHour: 8.5, endHour: 17.5 } },
  ],
  clients: kestrelClients,
  projects: kestrelProjects,
  tags: [tag("review", 2), tag("client call", 1), tag("filing", 1), tag("cleanup", 1.5)],
};

/** The three production customers. */
export const CUSTOMER_SPECS: readonly WorkspaceSpec[] = [BRIGHTLINE_STUDIO, NOMAD_DEV, KESTREL_ACCOUNTING];

/** What `pnpm db:seed` loads into development: Demo Co plus the customers, so production bugs reproduce locally. */
export const DEV_SPECS: readonly WorkspaceSpec[] = [DEMO_CO, ...CUSTOMER_SPECS];

export const DEMO_LOGIN_EMAIL = "demo@hourglass.test";
