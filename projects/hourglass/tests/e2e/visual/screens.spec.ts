// Visual baseline (CLK-81): one full-page screenshot per screen at 1440x800, light and dark, for the screen groups that
// CLK-63..65 and the Tailwind upgrade change. Run with `pnpm test:visual`; regenerate on purpose with
// `pnpm test:visual:update` and review the image diff in the PR.
//
// Determinism: the shared account gets a fixed email and name, the workspace a fixed name, and every row is seeded with
// fixed names, and entries on today at fixed UTC hours. Nothing on these screens shows a created-at time, so nothing
// is masked; if a screen starts showing one, pass `mask` to `snap`.
import type { Locator, Page } from "@playwright/test";
import type postgres from "postgres";
import { expect, SIGNED_OUT, test, type Workspace } from "../fixtures/account";
import { calendarOpened, dateField } from "../helpers";

const OWNER_EMAIL = "owner@visual.example.test";
const MEMBER_EMAIL = "member@visual.example.test";
const THEMES = ["light", "dark"] as const;

type Sql = postgres.Sql;

/** Emails are unique, and one throwaway database serves every test (and a restarted worker's second account). */
async function freeEmail(db: Sql, email: string, keepUserId: string) {
  await db`update "user" set email = 'retired-' || id || '@visual.example.test' where email = ${email} and id <> ${keepUserId}`;
}

async function seedOwner(db: Sql, workspace: Workspace) {
  await freeEmail(db, OWNER_EMAIL, workspace.userId);
  await db`update "user" set email = ${OWNER_EMAIL}, timezone = 'UTC' where id = ${workspace.userId}`;
}

async function seedCatalog(db: Sql, workspace: Workspace) {
  const ws = workspace.id;
  const [acme, globex] = await db<{ id: string }[]>`
    insert into clients (workspace_id, name) values (${ws}, 'Acme Co'), (${ws}, 'Globex') returning id`;
  await db`
    insert into projects (workspace_id, client_id, name, color, billable_by_default) values
      (${ws}, ${acme!.id}, 'Website redesign', '#2563eb', true),
      (${ws}, ${acme!.id}, 'Brand guidelines', '#db2777', false),
      (${ws}, ${globex!.id}, 'Quarterly report', '#16a34a', true),
      (${ws}, null, 'Internal admin', '#ea580c', false)`;
  await db`insert into tags (workspace_id, name) values (${ws}, 'design'), (${ws}, 'meeting'), (${ws}, 'review')`;
}

async function seedEntries(db: Sql, workspace: Workspace) {
  // The list shows the last two weeks relative to the server's clock, so entries sit on today at fixed UTC hours:
  // "This week" and "Today" never change, only the hours inside are fixed by the seed.
  const today = new Date().toISOString().slice(0, 10);
  const ids = await catalogIds(db, workspace);
  const day = (iso: string, hour: number, minutes: number, description: string, billable: boolean, project: string) => ({
    workspace_id: workspace.id,
    user_id: workspace.userId,
    description,
    billable,
    project_id: ids[project]!,
    started_at: new Date(`${iso}T${String(hour).padStart(2, "0")}:00:00Z`),
    ended_at: new Date(Date.parse(`${iso}T${String(hour).padStart(2, "0")}:00:00Z`) + minutes * 60_000),
    duration_seconds: minutes * 60,
  });
  const entries = await db<{ id: string; description: string }[]>`insert into time_entries ${db([
    day(today, 9, 90, "Wireframes for the pricing page", true, "Website redesign"),
    day(today, 13, 45, "Client call", true, "Quarterly report"),
    day(today, 15, 120, "Brand guideline draft", false, "Brand guidelines"),
  ])} returning id, description`;
  const tagged: [string, string[]][] = [
    ["Wireframes for the pricing page", ["design"]],
    ["Client call", ["meeting"]],
    ["Brand guideline draft", ["design", "review", "meeting"]],
  ];
  const tagIds = await catalogIds(db, workspace, "tags");
  const links = tagged.flatMap(([description, names]) =>
    names.map((name) => ({ time_entry_id: entries.find((e) => e.description === description)!.id, tag_id: tagIds[name]!, workspace_id: workspace.id })),
  );
  await db`insert into time_entry_tags ${db(links)}`;
}

/** Name to id for the projects (or tags) seedCatalog made. */
async function catalogIds(db: Sql, workspace: Workspace, table: "projects" | "tags" = "projects"): Promise<Record<string, string>> {
  const rows = await db<{ id: string; name: string }[]>`select id, name from ${db(table)} where workspace_id = ${workspace.id}`;
  return Object.fromEntries(rows.map((r) => [r.name, r.id]));
}

/** Tags an existing entry with existing tags, by name. */
async function tagEntry(db: Sql, workspace: Workspace, description: string, tagNames: string[]) {
  const tagIds = await catalogIds(db, workspace, "tags");
  const [entry] = await db<{ id: string }[]>`select id from time_entries where workspace_id = ${workspace.id} and description = ${description}`;
  await db`insert into time_entry_tags ${db(tagNames.map((name) => ({ time_entry_id: entry!.id, tag_id: tagIds[name]!, workspace_id: workspace.id })))}`;
}

/** CLK-205: long project and client names, the case the entry row's project slot exists for. */
async function seedLongProjectEntries(db: Sql, workspace: Workspace) {
  const today = new Date().toISOString().slice(0, 10);
  const rows = [
    ["Team sync", "Menu and signage", "Harbor Coffee", "#2563eb"],
    ["Homepage hero and navigation, first review round", "Website redesign", "Linden Hotel Group", "#db2777"],
    ["Booth layout", "Trade show kit", "Verde Outdoor", "#16a34a"],
    ["Annual report", "Menu and signage", "Harbor Coffee Roasters and Provisions Limited", "#ea580c"],
  ] as const;
  for (const [i, [description, project, client, color]] of rows.entries()) {
    const [c] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, ${client}) returning id`;
    const [p] = await db<{ id: string }[]>`insert into projects (workspace_id, client_id, name, color) values (${workspace.id}, ${c!.id}, ${project}, ${color}) returning id`;
    const start = new Date(`${today}T0${rows.length - i}:00:00Z`);
    await db`insert into time_entries (workspace_id, user_id, description, project_id, started_at, ended_at, duration_seconds)
      values (${workspace.id}, ${workspace.userId}, ${description}, ${p!.id}, ${start}, ${new Date(start.getTime() + 1_800_000)}, 1800)`;
  }
}

/** CLK-26: one fixed past week (Mon 2026-03-09), so no "today" column or now line moves the shot. Hours are UTC, the owner's zone. */
async function seedCalendarWeek(db: Sql, workspace: Workspace) {
  const ids = await catalogIds(db, workspace);
  const entry = (date: string, hour: number, minute: number, minutes: number, description: string, project: string | null) => {
    const start = new Date(`${date}T${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}:00Z`);
    return {
      workspace_id: workspace.id,
      user_id: workspace.userId,
      description,
      project_id: project ? ids[project]! : null,
      started_at: start,
      ended_at: new Date(start.getTime() + minutes * 60_000),
      duration_seconds: minutes * 60,
    };
  };
  await db`insert into time_entries ${db([
    entry("2026-03-09", 9, 0, 90, "Wireframes for the pricing page", "Website redesign"),
    entry("2026-03-09", 13, 0, 45, "Client call", "Quarterly report"),
    entry("2026-03-09", 15, 0, 120, "Brand guideline draft", "Brand guidelines"),
    entry("2026-03-10", 8, 30, 15, "Standup", null),
    entry("2026-03-10", 9, 0, 240, "Homepage build", "Website redesign"),
    entry("2026-03-10", 9, 30, 60, "Review thread with design", "Brand guidelines"),
    entry("2026-03-11", 10, 0, 480, "Quarterly report, data pass", "Quarterly report"),
    entry("2026-03-11", 13, 0, 60, "Lunch and admin", "Internal admin"),
    entry("2026-03-12", 22, 0, 180, "Late deploy", "Website redesign"),
  ])}`;
}

/**
 * CLK-16: the chart labels its days, so the report is shot over one fixed week, never "today". It is in a past year:
 * the date control leaves the year off the current one, so a week of this year would be worded differently next year.
 */
const SUMMARY_MONDAY = "2025-03-10";
const REPORT_WEEK = `/reports/summary?from=${SUMMARY_MONDAY}&to=2025-03-16`;
/** A past year: the rows then always write their year, so the shot does not change on New Year's Day. */
const DETAILED_MONDAY = "2025-03-10";
const DETAILED_WEEK = `/reports/detailed?from=${DETAILED_MONDAY}&to=2025-03-16`;
const WEEKLY_WEEK = "/reports/weekly?from=2026-03-09&to=2026-03-15";

async function seedReportEntries(db: Sql, workspace: Workspace, monday = "2026-03-09") {
  const members = await db<{ id: string; name: string }[]>`
    select u.id, u.name from workspace_members m join "user" u on u.id = m.user_id where m.workspace_id = ${workspace.id}`;
  const projects = await db<{ id: string; name: string }[]>`select id, name from projects where workspace_id = ${workspace.id}`;
  const projectId = (name: string) => projects.find((p) => p.name === name)?.id ?? null;
  const entry = (userId: string, day: number, hour: number, seconds: number, project: string | null, description: string, billable: boolean) => {
    const start = Date.parse(`${monday}T00:00:00Z`) + (day * 24 + hour) * 3_600_000;
    return {
      workspace_id: workspace.id,
      user_id: userId,
      project_id: project ? projectId(project) : null,
      description,
      billable,
      started_at: new Date(start),
      ended_at: new Date(start + seconds * 1000),
      duration_seconds: seconds,
    };
  };
  const ada = members.find((m) => m.name === "Ada Member")?.id ?? workspace.userId;
  await db`insert into time_entries ${db([
    entry(workspace.userId, 0, 8, 5400, "Website redesign", "Wireframes for the pricing page", true),
    entry(workspace.userId, 1, 13, 2700, "Quarterly report", "Client call", true),
    entry(workspace.userId, 2, 15, 7200 + 31, "Brand guidelines", "Brand guideline draft", false),
    entry(ada, 0, 10, 3600 + 12, "Website redesign", "Homepage build", true),
    entry(ada, 3, 16, 1500, null, "Admin", false),
  ])}`;
}

/** CLK-25: a rate for one of the two billable projects, so the amounts show a sum, a row without a rate and the sentence about it. */
async function seedProjectRate(db: Sql, workspace: Workspace) {
  await db`insert into billable_rates (workspace_id, project_id, currency, rate_minor, effective_from)
    select ${workspace.id}, id, 'USD', 9500, '2025-01-01Z' from projects where workspace_id = ${workspace.id} and name = 'Website redesign'`;
}

async function seedTeam(db: Sql, workspace: Workspace) {
  const memberId = crypto.randomUUID();
  await freeEmail(db, MEMBER_EMAIL, memberId);
  await db`insert into "user" (id, name, email) values (${memberId}, 'Ada Member', ${MEMBER_EMAIL})`;
  await db`insert into workspace_members (workspace_id, user_id, role) values (${workspace.id}, ${memberId}, 'member')`;
}

/**
 * CLK-357: two pending invites, one from the owner and one from someone who may not invite (seedTeam's member). The row
 * shows the expiry date, so that is a fixed one; the rows of an earlier theme are deleted first, because a token is unique.
 */
async function seedTeamInvites(db: Sql, workspace: Workspace) {
  const [ada] = await db<{ user_id: string }[]>`select user_id from workspace_members where workspace_id = ${workspace.id} and role = 'member'`;
  const rows = [
    ["new.hire@visual.example.test", "visual-invite-from-the-owner", workspace.userId],
    ["contractor@visual.example.test", "visual-invite-from-a-former-admin", ada!.user_id],
  ] as const;
  for (const [i, [email, token, sender]] of rows.entries()) {
    await db`delete from workspace_invites where token = ${token}`;
    await db`insert into workspace_invites (workspace_id, email, token, invited_by, created_at, expires_at)
      values (${workspace.id}, ${email}, ${token}, ${sender}, ${new Date(Date.now() - (rows.length - i) * 60_000)}, '2099-03-20T12:00:00Z')`;
  }
}

/** CLK-448: the owner alone in this test's workspace, and a member of two others. */
async function seedTeams(db: Sql, workspace: Workspace) {
  await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
  for (const name of ["Harbor Coffee", "Linden Hotel Group"]) {
    const [team] = await db<{ id: string }[]>`insert into workspaces (name) values (${name}) returning id`;
    await db`insert into workspace_members (workspace_id, user_id, role) values (${team!.id}, ${workspace.userId}, 'member')`;
  }
}

async function settle(page: Page) {
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => document.fonts.ready);
}

async function snap(page: Page, name: string, theme: string, mask: Locator[] = []) {
  await settle(page);
  await expect(page).toHaveScreenshot(`${name}-${theme}.png`, { fullPage: true, mask, maskColor: "#7c898a" });
}

const isAtEnd = (scroller: Locator) => scroller.evaluate((el) => el.scrollLeft > 0 && el.scrollWidth - el.clientWidth - el.scrollLeft < 1);

/** Scrolls a wide table to its end. It has to be shown first: a streamed page React has not revealed yet cannot scroll. */
async function scrollToEnd(scroller: Locator) {
  await expect(scroller).toBeVisible();
  await scroller.evaluate((el) => el.scrollTo({ left: el.scrollWidth }));
  await expect.poll(() => isAtEnd(scroller)).toBe(true);
}

// Route-level loading skeletons (CLK-116): the page's own request is held after the router has prefetched the loading
// boundary, so the skeleton stays on screen for the shot. Each starts from another screen and follows a link to this one.
// `boundary` is the loading.tsx the shot is meant to show and `label` its SkeletonRegion label: the shot only counts when
// that boundary (not the generic `src/app/(app)/loading.tsx`) is on screen (CLK-213).
const LOADING_SCREENS = [
  { name: "my-week", path: "/dashboard", from: "/profile", boundary: "src/app/(app)/dashboard/loading.tsx", label: "Loading your week" },
  { name: "tracker", path: "/tracker", from: "/profile", boundary: "src/app/(app)/tracker/loading.tsx", label: "Loading the time tracker" },
  { name: "clients", path: "/clients", from: "/profile", boundary: "src/app/(app)/clients/loading.tsx", label: "Loading clients" },
  { name: "projects", path: "/projects", from: "/profile", boundary: "src/app/(app)/projects/loading.tsx", label: "Loading projects" },
  { name: "tags", path: "/tags", from: "/profile", boundary: "src/app/(app)/tags/loading.tsx", label: "Loading tags" },
  { name: "team", path: "/team", from: "/profile", boundary: "src/app/(app)/team/loading.tsx", label: "Loading the team" },
  { name: "reports", path: "/reports", from: "/profile", boundary: "src/app/(app)/reports/loading.tsx", label: "Loading report" },
  { name: "timesheet", path: "/timesheet", from: "/profile", boundary: "src/app/(app)/timesheet/loading.tsx", label: "Loading the timesheet" },
  { name: "reports-detailed", path: "/reports/detailed", from: "/reports/summary", boundary: "src/app/(app)/reports/detailed/loading.tsx", label: "Loading the detailed report" },
  { name: "reports-weekly", path: "/reports/weekly", from: "/reports/summary", boundary: "src/app/(app)/reports/weekly/loading.tsx", label: "Loading the weekly report" },
  { name: "calendar", path: "/calendar", from: "/profile", boundary: "src/app/(app)/calendar/loading.tsx", label: "Loading the calendar" },
  { name: "settings", path: "/settings", from: "/profile", boundary: "src/app/(app)/settings/loading.tsx", label: "Loading settings" },
  { name: "profile", path: "/profile", from: "/settings", boundary: "src/app/(app)/profile/loading.tsx", label: "Loading your profile" },
] as const;

type LoadingScreen = (typeof LOADING_SCREENS)[number];

/**
 * Next prefetches a link in two requests: the route tree (`next-router-segment-prefetch`), then the data that carries the
 * loading boundary. Only after the second has finished does a click show that boundary; before, it shows the nearest one
 * the router already has. This resolves when the second request for `path` (or a redirect target under it) is done.
 */
async function loadingBoundaryPrefetched(page: Page, path: string) {
  await page.waitForResponse((res) => {
    const headers = res.request().headers();
    const pathname = new URL(res.url()).pathname;
    const own = pathname === path || pathname.startsWith(`${path}/`);
    return own && headers["rsc"] === "1" && Boolean(headers["next-router-prefetch"]) && !headers["next-router-segment-prefetch"];
  });
}

async function snapLoading(page: Page, screen: LoadingScreen, theme: string) {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => (release = resolve));
  const prefetched = loadingBoundaryPrefetched(page, screen.path);
  await page.goto(screen.from);
  if (screen.path === "/profile") {
    // The Profile link sits in the closed account menu, which the router only prefetches while it is shown.
    const menu = page.getByLabel("Account menu");
    await menu.click();
    await expect(page.locator(`a[href="${screen.path}"]`)).toBeVisible();
    await prefetched;
    await menu.click();
  }
  await prefetched;
  await settle(page);
  await page.route(
    (url) => url.pathname === screen.path,
    async (route) => {
      const headers = route.request().headers();
      if (headers["rsc"] !== "1" || headers["next-router-prefetch"]) return route.continue();
      await gate;
      await route.continue().catch(() => {});
    },
  );
  // A link click event, so the account menu (which holds the Profile link) stays closed in the shot.
  await page.locator(`a[href="${screen.path}"]`).first().dispatchEvent("click");
  await expect(page.getByTestId("loading-skeleton")).toBeVisible();
  await expect(page.getByTestId("loading-skeleton"), `the shot must show ${screen.boundary}`).toContainText(screen.label);
  await page.evaluate(() => document.fonts.ready);
  await expect(page).toHaveScreenshot(`loading-${screen.name}-${theme}.png`, { fullPage: true });
  release();
  await expect(page.getByTestId("loading-skeleton")).toBeHidden();
}

for (const theme of THEMES) {
  test.describe(`${theme} theme`, () => {
    test.use({ colorScheme: theme, workspaceName: "Visual Studio" });

    test.beforeEach(async ({ db, workspace }) => {
      await seedOwner(db, workspace);
    });

    test(`shell and tracker, empty (${theme})`, async ({ page }) => {
      await page.goto("/tracker");
      await snap(page, "tracker-empty", theme);
    });

    test(`tracker with entries (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedEntries(db, workspace);
      await page.goto("/tracker");
      await snap(page, "tracker-entries", theme);
    });

    test(`tracker with long project and client names (${theme})`, async ({ page, db, workspace }) => {
      await seedLongProjectEntries(db, workspace);
      await page.goto("/tracker");
      await snap(page, "tracker-long-projects", theme);
    });

    test(`tracker rows at 375 (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedEntries(db, workspace);
      await seedLongProjectEntries(db, workspace);
      await tagEntry(db, workspace, "Homepage hero and navigation, first review round", ["design", "meeting"]);
      await page.setViewportSize({ width: 375, height: 1500 });
      await page.goto("/tracker");
      await snap(page, "tracker-rows-375", theme);
    });

    test(`tracker with a running timer (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedEntries(db, workspace);
      await page.goto("/tracker");
      await page.getByLabel("Description").fill("Review the pricing page copy");
      await page.getByRole("button", { name: "Start" }).click();
      await expect(page.getByRole("button", { name: "Stop" })).toBeEnabled();
      await snap(page, "tracker-running", theme, [page.getByTestId("timer-elapsed")]);
    });

    // CLK-225: the widths where the timer bar used to run past its card, with a project, its client and billable on.
    for (const width of theme === "light" ? [900, 1024, 1100] : [1024]) {
      test(`tracker with a running billable project at ${width} (${theme})`, async ({ page, db, workspace }) => {
        await seedCatalog(db, workspace);
        await seedEntries(db, workspace);
        await page.setViewportSize({ width, height: 800 });
        await page.goto("/tracker");
        await page.getByLabel("Description").fill("Review the pricing page copy");
        await page.getByTestId("timer-bar").getByTestId("project-picker").click();
        await page.getByRole("option", { name: "Website redesign" }).click();
        await page.getByRole("button", { name: "Start" }).click();
        await expect(page.getByRole("button", { name: "Stop" })).toBeEnabled();
        await snap(page, `tracker-running-${width}`, theme, [page.getByTestId("timer-elapsed")]);
      });
    }

    // CLK-404. Its own zone keeps the start a one-digit hour of the morning, so the masked time has one width.
    for (const [name, width, height] of [["tracker-long-timer", 1440, 800], ["tracker-long-timer-375", 375, 812]] as const) {
      test(`tracker with a long-running timer, ${width} (${theme})`, async ({ page, db, workspace }) => {
        const ahead = 14 - new Date().getUTCHours();
        await db`update "user" set timezone = ${ahead >= 0 ? `Etc/GMT-${ahead}` : `Etc/GMT+${-ahead}`} where id = ${workspace.userId}`;
        await db`insert into time_entries (workspace_id, user_id, description, started_at)
          values (${workspace.id}, ${workspace.userId}, 'Review the pricing page copy', now() - interval '11 hours 5 minutes 5 seconds')`;
        await page.setViewportSize({ width, height });
        await page.goto("/tracker");
        await expect(page.getByTestId("long-timer-details")).toBeVisible();
        await expect(page.getByRole("button", { name: "Stop" })).toBeEnabled();
        await snap(page, name, theme, [page.getByTestId("timer-elapsed"), page.getByTestId("long-timer-since")]);
      });
    }

    test(`tracker with the project picker open (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedEntries(db, workspace);
      await page.goto("/tracker");
      await page.getByTestId("timer-bar").getByTestId("project-picker").click();
      await expect(page.getByRole("option", { name: "No project" })).toBeVisible();
      await snap(page, "tracker-project-picker", theme);
    });

    test(`tracker with the tag picker open (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedEntries(db, workspace);
      await page.goto("/tracker");
      await page.getByTestId("entry-row").first().getByTestId("tag-picker").click();
      await expect(page.getByRole("option", { name: "design" })).toBeVisible();
      await snap(page, "tracker-tag-picker", theme);
    });

    test(`tracker in manual mode (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedEntries(db, workspace);
      await page.goto("/tracker");
      await page.getByRole("button", { name: "Manual mode" }).click();
      const bar = page.getByTestId("timer-bar");
      await bar.getByLabel("Description").fill("Client call");
      await bar.getByLabel("Start time").fill("22:00");
      await bar.getByLabel("End time").fill("01:00");
      await bar.getByLabel("Date").fill("2026-12-01");
      await bar.getByLabel("Date").blur();
      await snap(page, "tracker-manual", theme);
    });

    test(`tracker manual mode with a running timer (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedEntries(db, workspace);
      await page.goto("/tracker");
      await page.getByLabel("Description").fill("Review the pricing page copy");
      await page.getByRole("button", { name: "Start" }).click();
      await expect(page.getByRole("button", { name: "Stop" })).toBeEnabled();
      await page.getByRole("button", { name: "Manual mode" }).click();
      const bar = page.getByTestId("timer-bar");
      await expect(bar.getByTestId("timer-running-strip")).toBeVisible();
      await snap(page, "tracker-manual-running", theme, [bar.getByTestId("timer-elapsed"), bar.getByLabel("Date", { exact: true }), bar.getByLabel("Start time"), bar.getByLabel("End time")]);
    });

    test(`tracker manual mode asking about an overnight entry (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedEntries(db, workspace);
      await page.goto("/tracker");
      await page.getByRole("button", { name: "Manual mode" }).click();
      const bar = page.getByTestId("timer-bar");
      await bar.getByLabel("Description").fill("Client call");
      await bar.getByLabel("Start time").fill("15:00");
      await bar.getByLabel("End time").fill("14:00");
      await bar.getByLabel("Date").fill("2026-12-01");
      await bar.getByRole("button", { name: "Add", exact: true }).click();
      await expect(bar.getByTestId("overnight-confirm")).toBeVisible();
      await snap(page, "tracker-manual-overnight", theme);
    });

    test(`tracker manual mode asking about an overlapping entry (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedEntries(db, workspace);
      await page.goto("/tracker");
      await page.getByRole("button", { name: "Manual mode" }).click();
      const bar = page.getByTestId("timer-bar");
      await bar.getByLabel("Description").fill("Client call");
      await bar.getByLabel("Start time").fill("00:00");
      await bar.getByLabel("End time").fill("23:30");
      await bar.getByRole("button", { name: "Add", exact: true }).click();
      await expect(bar.getByTestId("entry-confirm")).toContainText("Overlaps 3 entries");
      // The Date input shows today, so it is masked: the shot must not change with the day it is taken.
      await snap(page, "tracker-manual-overlap", theme, [bar.getByLabel("Date", { exact: true })]);
    });

    test(`calendar week (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedCalendarWeek(db, workspace);
      await page.goto("/calendar?view=week&date=2026-03-11");
      await calendarOpened(page);
      await expect(page.getByTestId("calendar-block")).toHaveCount(10);
      await snap(page, "calendar-week", theme);
    });

    test(`calendar week with the editor open (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedCalendarWeek(db, workspace);
      await page.goto("/calendar?view=week&date=2026-03-11");
      await calendarOpened(page);
      await page.getByTestId("calendar-block").filter({ hasText: "Homepage build" }).click();
      await expect(page.getByRole("dialog", { name: "Edit entry" })).toBeVisible();
      await calendarOpened(page);
      await snap(page, "calendar-edit", theme);
    });

    test(`calendar day at 375 (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedCalendarWeek(db, workspace);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto("/calendar?view=day&date=2026-03-10");
      await calendarOpened(page);
      await expect(page.getByTestId("calendar-block")).toHaveCount(3);
      await snap(page, "calendar-day-375", theme);
    });

    test(`calendar week at 375 (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedCalendarWeek(db, workspace);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto("/calendar?view=week&date=2026-03-11");
      await calendarOpened(page);
      await expect(page.getByTestId("calendar-block").first()).toBeVisible();
      await snap(page, "calendar-week-375", theme);
    });

    test(`calendar, empty week (${theme})`, async ({ page }) => {
      await page.goto("/calendar?view=week&date=2026-03-11");
      await calendarOpened(page);
      await expect(page.getByTestId("calendar-empty")).toBeVisible();
      await snap(page, "calendar-empty", theme);
    });

    test(`timesheet week (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedCalendarWeek(db, workspace);
      await page.goto("/timesheet?week=2026-03-11");
      await expect(page.getByTestId("timesheet-row")).toHaveCount(5);
      await snap(page, "timesheet-week", theme);
    });

    test(`timesheet week at 375, scrolled to its totals (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedCalendarWeek(db, workspace);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto("/timesheet?week=2026-03-11");
      await expect(page.getByTestId("timesheet-row")).toHaveCount(5);
      await scrollToEnd(page.locator("[data-slot=table-container]"));
      await snap(page, "timesheet-week-375", theme);
    });

    // CLK-300: the shell with a running timer. The same screen without one is the timesheet shot above.
    for (const [name, width, height] of [["shell-timer", 1440, 800], ["shell-timer-375", 375, 812]] as const) {
      test(`shell with a running timer, ${width} (${theme})`, async ({ page, db, workspace }) => {
        await seedCatalog(db, workspace);
        await seedCalendarWeek(db, workspace);
        await db`insert into time_entries (workspace_id, user_id, description, started_at)
          values (${workspace.id}, ${workspace.userId}, 'Homepage hero and navigation, first review round', date_trunc('second', now()) - interval '1 hour')`;
        await page.setViewportSize({ width, height });
        await page.goto("/timesheet?week=2026-03-11");
        await expect(page.getByTestId("timesheet-row")).toHaveCount(5);
        await expect(page.getByRole("button", { name: "Stop timer" })).toBeEnabled();
        await snap(page, name, theme, [page.getByTestId("header-timer-elapsed")]);
      });
    }

    // CLK-378: another tab switched workspace, so the Stop here did not reach the timer.
    for (const [name, width, height] of [["timer-elsewhere", 1440, 800], ["timer-elsewhere-375", 375, 812]] as const) {
      test(`a Stop that finds the timer in another workspace, ${width} (${theme})`, async ({ page, db, workspace }) => {
        await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
        await db`insert into time_entries (workspace_id, user_id, description, started_at)
          values (${workspace.id}, ${workspace.userId}, 'Homepage hero and navigation, first review round', date_trunc('second', now()) - interval '1 hour')`;
        const [other] = await db<{ id: string }[]>`insert into workspaces (name) values ('Visual Freelance') returning id`;
        await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'owner')`;
        await page.setViewportSize({ width, height });
        await page.goto("/tags");
        const stop = page.getByRole("button", { name: "Stop timer" });
        await expect(stop).toBeEnabled();
        await db`update session set active_workspace_id = ${other!.id} where user_id = ${workspace.userId}`;
        await stop.click();
        await expect(page.getByTestId("header-timer-notice")).toContainText("Switch to Visual Studio to stop it.");
        await expect(stop).toBeEnabled();
        await snap(page, name, theme, [page.getByTestId("header-timer-elapsed")]);
      });
    }

    for (const [name, size] of [["timesheet-teammate", null], ["timesheet-teammate-375", { width: 375, height: 812 }]] as const) {
      test(`${name}: an owner on a teammate's week (${theme})`, async ({ page, db, workspace, addMember }) => {
        await seedOwner(db, workspace);
        await seedCatalog(db, workspace);
        await seedCalendarWeek(db, workspace);
        const sam = await addMember("Sam Rivera");
        // Another zone than the owner's, so the notice names it. Every entry stays on its day.
        await db`update "user" set timezone = 'America/New_York' where id = ${sam.userId}`;
        await db`update time_entries set user_id = ${sam.userId} where workspace_id = ${workspace.id}`;
        if (size) await page.setViewportSize(size);
        await page.goto(`/timesheet?week=2026-03-11&member=${sam.userId}`);
        await expect(page.getByTestId("timesheet-row")).toHaveCount(5);
        await snap(page, name, theme);
      });
    }

    // CLK-118: below 640px the workspace switcher is in the navigation sheet.
    test(`navigation sheet with its switcher open at 375 (${theme})`, async ({ page, db, workspace }) => {
      await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
      const [other] = await db<{ id: string }[]>`insert into workspaces (name) values ('Visual Freelance') returning id`;
      await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'owner')`;
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto("/tags");
      await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("dialog").getByTestId("workspace-switcher").locator("summary").click();
      await expect(page.getByRole("menuitem", { name: "Visual Freelance" })).toBeVisible();
      await snap(page, "shell-sheet-375", theme);
    });

    // CLK-370: a switch that fails with the sheet shut, while somebody types, is signed on the menu button.
    test(`menu button after a switch failed with the sheet shut at 375 (${theme})`, async ({ page, db, workspace }) => {
      await db`delete from workspace_members where user_id = ${workspace.userId} and workspace_id <> ${workspace.id}`;
      const [other] = await db<{ id: string }[]>`insert into workspaces (name) values ('Visual Freelance') returning id`;
      await db`insert into workspace_members (workspace_id, user_id, role) values (${other!.id}, ${workspace.userId}, 'owner')`;
      await page.setViewportSize({ width: 375, height: 812 });
      await page.clock.install();
      await page.goto("/tracker");
      await page.getByRole("button", { name: "Open menu" }).click();
      await page.getByRole("dialog").getByTestId("workspace-switcher").locator("summary").click();
      let answer = () => {};
      const held = new Promise<void>((resolve) => (answer = resolve));
      await page.route(
        (url) => url.pathname === "/tracker",
        async (route) => {
          if (route.request().method() !== "POST") return route.continue();
          await held;
          await route.fulfill({ status: 500, contentType: "text/plain", body: "down" });
        },
      );
      await page.getByRole("menuitem", { name: "Visual Freelance" }).click();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
      // The page is held while the switch is on its way (CLK-379): after ten seconds the menu says so, and is closed.
      await page.clock.runFor(10_000);
      await expect(page.getByRole("dialog").getByRole("alert")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toBeHidden();
      await page.getByRole("textbox", { name: "Description" }).focus();
      answer();
      await expect(page.getByTestId("switch-failed")).toBeVisible();
      await snap(page, "shell-switch-failed-375", theme);
    });

    // CLK-393: a search that matches nothing, the same on every list.
    for (const noun of ["clients", "tags"] as const) {
      test(`${noun}, no match (${theme})`, async ({ page, db, workspace }) => {
        await seedCatalog(db, workspace);
        await page.goto(`/${noun}?q=zzz`);
        await expect(page.getByTestId(`${noun}-empty`)).toBeVisible();
        await snap(page, `${noun}-no-match`, theme);
      });
    }

    // CLK-393: the date control, open. The week is fixed, so neither month holds today.
    for (const [name, size] of [["timesheet-picker", null], ["timesheet-picker-375", { width: 375, height: 812 }]] as const) {
      test(`${name} (${theme})`, async ({ page }) => {
        if (size) await page.setViewportSize(size);
        await page.goto("/timesheet?week=2026-03-11");
        await expect(page.getByTestId("timesheet-empty")).toBeVisible();
        await dateField(page).click();
        await expect(page.getByRole("dialog", { name: "Choose dates" })).toBeVisible();
        await snap(page, name, theme);
      });
    }

    test(`timesheet, empty week (${theme})`, async ({ page }) => {
      await page.goto("/timesheet?week=2026-03-11");
      await expect(page.getByTestId("timesheet-empty")).toBeVisible();
      await snap(page, "timesheet-empty", theme);
    });

    test(`tracker row time editor asking about an overlapping entry (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedEntries(db, workspace);
      await page.goto("/tracker");
      await page.getByTestId("entry-row").filter({ hasText: "Client call" }).getByTitle("Edit start, end and date").click();
      const editor = page.getByLabel("Edit time");
      await editor.getByLabel("Start time").fill("10:00");
      await editor.getByLabel("End time").fill("16:00");
      await editor.getByLabel("End time").press("Enter");
      await expect(editor.getByTestId("entry-confirm")).toContainText("Overlaps 2 entries");
      await snap(page, "tracker-row-overlap", theme, [editor.getByLabel("Date", { exact: true })]);
    });

    test(`clients (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await page.goto("/clients");
      await snap(page, "clients", theme);
    });

    test(`clients, archive confirm and its toast (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await page.goto("/clients");
      await page.getByRole("button", { name: "More actions for Acme Co" }).click();
      await page.getByRole("menuitem", { name: "Archive" }).click();
      const dialog = page.getByRole("dialog", { name: 'Archive "Acme Co"?' });
      await expect(dialog).toBeVisible();
      await snap(page, "clients-archive-confirm", theme);
      await dialog.getByRole("button", { name: "Archive client and projects" }).click();
      await expect(page.getByTestId("client-toast")).toContainText("Archived Acme Co and 2 projects.");
      await snap(page, "clients-archive-toast", theme);
      await page.context().setOffline(true);
      await page.getByTestId("client-toast").getByRole("button", { name: "Undo" }).click();
      await expect(page.getByTestId("client-toast")).toContainText("Couldn't confirm that archiving Acme Co was undone");
      await page.mouse.move(0, 0);
      await snap(page, "clients-undo-offline", theme);
    });

    test(`clients, restore confirm (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await db.begin(async (tx) => {
        const [acme] = await tx<{ id: string }[]>`update clients set archived_at = now() where workspace_id = ${workspace.id} and name = 'Acme Co' returning id`;
        await tx`update projects set archived_at = now() where client_id = ${acme!.id}`;
      });
      await page.goto("/clients?status=archived");
      await page.getByRole("button", { name: "More actions for Acme Co" }).click();
      await page.getByRole("menuitem", { name: "Restore" }).click();
      await expect(page.getByRole("dialog", { name: "Restore Acme Co and its 2 projects?" })).toBeVisible();
      await snap(page, "clients-restore-confirm", theme);
    });

    for (const [name, size] of [["projects", null], ["projects-375", { width: 375, height: 812 }]] as const) {
      test(`${name} with tracked time (${theme})`, async ({ page, db, workspace }) => {
        await seedCatalog(db, workspace);
        await seedEntries(db, workspace);
        if (size) await page.setViewportSize(size);
        await page.goto("/projects");
        await snap(page, name, theme);
      });
    }

    for (const [name, size] of [["projects-pages", null], ["projects-pages-375", { width: 375, height: 812 }]] as const) {
      test(`${name}, the last page with its pager (${theme})`, async ({ page, db, workspace }) => {
        await db`insert into projects (workspace_id, name, color)
                 select ${workspace.id}, 'Project ' || lpad(i::text, 2, '0'), '#2563eb' from generate_series(1, 56) as i`;
        if (size) await page.setViewportSize(size);
        await page.goto("/projects?page=2");
        await snap(page, name, theme);
      });
    }

    test(`tags (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await page.goto("/tags");
      await snap(page, "tags", theme);
    });

    for (const width of [1440, 375]) {
      const name = width === 375 ? "settings-375" : "settings";
      test(`${name} with two rates (${theme})`, async ({ page, db, workspace }) => {
        await db`insert into billable_rates (workspace_id, currency, rate_minor, effective_from) values
          (${workspace.id}, 'USD', 5000, '2026-01-01Z'), (${workspace.id}, 'USD', 6000, '2026-06-01Z')`;
        await page.setViewportSize({ width, height: width === 375 ? 1040 : 800 });
        await page.goto("/settings");
        // The start date defaults to today.
        await snap(page, name, theme, [page.getByLabel("Start date")]);
      });

      // Changing the older rate, refused because the newer one starts on that date.
      test(`${name} changing a rate, refused (${theme})`, async ({ page, db, workspace }) => {
        await db`insert into billable_rates (workspace_id, currency, rate_minor, effective_from) values
          (${workspace.id}, 'USD', 5000, '2026-01-01Z'), (${workspace.id}, 'USD', 6000, '2026-06-01Z')`;
        await page.setViewportSize({ width, height: width === 375 ? 1100 : 800 });
        await page.goto("/settings");
        await page.getByRole("button", { name: "Change 50.00" }).click();
        await page.getByLabel("Start date").fill("2026-06-01");
        await page.getByRole("button", { name: "Save change" }).click();
        await expect(page.getByText("Another rate already starts then.")).toBeVisible();
        await snap(page, `${name}-change`, theme);
      });

      test(`${name} asking before a currency change (${theme})`, async ({ page, db, workspace }) => {
        await db`insert into billable_rates (workspace_id, currency, rate_minor, effective_from) values
          (${workspace.id}, 'USD', 5000, '2026-01-01Z'), (${workspace.id}, 'USD', 6000, '2026-06-01Z'), (${workspace.id}, 'EUR', 4500, '2026-01-01Z')`;
        const [project] = await db<{ id: string }[]>`insert into projects (workspace_id, name, color) values (${workspace.id}, 'Website', '#2563eb') returning id`;
        await db`insert into billable_rates (workspace_id, project_id, currency, rate_minor, effective_from) values (${workspace.id}, ${project!.id}, 'USD', 8000, '2026-01-01Z')`;
        await page.setViewportSize({ width, height: width === 375 ? 1100 : 800 });
        await page.goto("/settings");
        await page.getByLabel("Currency", { exact: true }).selectOption("EUR");
        await page.getByRole("button", { name: "Update currency" }).click();
        await expect(page.getByRole("dialog", { name: "Change the currency to EUR?" })).toBeVisible();
        await snap(page, `${name}-currency-confirm`, theme, [page.getByLabel("Start date")]);
      });

      test(`${name} with rates kept in another currency (${theme})`, async ({ page, db, workspace }) => {
        await db`insert into billable_rates (workspace_id, currency, rate_minor, effective_from) values (${workspace.id}, 'USD', 5000, '2026-01-01Z')`;
        await db`update workspaces set currency = 'EUR' where id = ${workspace.id}`;
        await page.setViewportSize({ width, height: width === 375 ? 1100 : 800 });
        await page.goto("/settings");
        await expect(page.getByText("Rates in USD are kept")).toBeVisible();
        await snap(page, `${name}-currency-kept`, theme);
      });

      // CLK-445. The browser's clock is fixed, because the question names the day 14 days from now.
      test(`${name} asking before the workspace is deleted (${theme})`, async ({ page, db, workspace }) => {
        await seedCatalog(db, workspace);
        await seedEntries(db, workspace);
        await page.clock.setFixedTime(new Date("2026-06-01T10:00:00Z"));
        await page.setViewportSize({ width, height: width === 375 ? 1100 : 800 });
        await page.goto("/settings");
        await page.locator("main").getByRole("button", { name: "Delete workspace" }).click();
        await page.getByLabel("Type the workspace's name to confirm").fill(workspace.name);
        await expect(page.getByRole("dialog").getByRole("button", { name: "Delete workspace" })).toBeEnabled();
        await snap(page, `${name}-delete-confirm`, theme, [page.getByLabel("Start date")]);
      });
    }

    // Desktop at the config's size, and a phone: the toolbar wraps, the rows stack and the dialog is a sheet.
    for (const [suffix, size] of [["", null], ["-375", { width: 375, height: 812 }]] as const) {
      test(`team${suffix} (${theme})`, async ({ page, db, workspace }) => {
        await seedTeam(db, workspace);
        if (size) await page.setViewportSize(size);
        await page.goto("/team");
        await snap(page, `team${suffix}`, theme);
      });

      test(`team with invites${suffix} (${theme})`, async ({ page, db, workspace }) => {
        await seedTeam(db, workspace);
        await seedTeamInvites(db, workspace);
        if (size) await page.setViewportSize(size);
        await page.goto("/team?tab=invites");
        await expect(page.getByTestId("invite-row")).toHaveCount(2);
        await snap(page, `team-invites${suffix}`, theme);
      });

      test(`team invite dialog${suffix} (${theme})`, async ({ page, db, workspace }) => {
        await seedTeam(db, workspace);
        if (size) await page.setViewportSize(size);
        await page.goto("/team");
        await page.getByRole("button", { name: "Invite", exact: true }).click();
        await expect(page.getByRole("dialog", { name: "Invite a member" })).toBeVisible();
        await snap(page, `team-invite-dialog${suffix}`, theme);
      });
    }

    test(`reports summary (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedTeam(db, workspace);
      await seedReportEntries(db, workspace, SUMMARY_MONDAY);
      await page.goto(REPORT_WEEK);
      await snap(page, "reports-summary", theme);
    });

    test(`reports summary at 375 (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedTeam(db, workspace);
      await seedReportEntries(db, workspace, SUMMARY_MONDAY);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(REPORT_WEEK);
      await snap(page, "reports-summary-375", theme);
    });

    test(`reports summary by client and user, expanded (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedTeam(db, workspace);
      await seedReportEntries(db, workspace, SUMMARY_MONDAY);
      await page.goto(REPORT_WEEK);
      await page.getByLabel("Group by").selectOption("client");
      await page.getByLabel("Then by").selectOption("user");
      await page.getByRole("button", { name: "Acme Co" }).click();
      await expect(page.getByTestId("summary-child-row")).toHaveCount(2);
      await snap(page, "reports-summary-nested", theme);
    });

    test(`reports summary, filtered with the client menu open (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedTeam(db, workspace);
      await seedReportEntries(db, workspace, SUMMARY_MONDAY);
      await page.goto(REPORT_WEEK);
      await page.getByLabel("Billable", { exact: true }).selectOption("yes");
      await expect(page).toHaveURL(/billable=yes/);
      await page.getByTestId("filter-client").click();
      await page.getByRole("option", { name: "Acme Co" }).click();
      await expect(page).toHaveURL(/client=/);
      await expect(page.getByRole("button", { name: "Client, 1 selected" })).toBeVisible();
      await snap(page, "reports-summary-filtered", theme);
    });

    test(`reports summary, empty (${theme})`, async ({ page }) => {
      // A week with no time, by its dates: "This week" would be worded anew every week.
      await page.goto("/reports/summary?from=2025-03-03&to=2025-03-09");
      await snap(page, "reports-summary-empty", theme);
    });

    test(`reports detailed (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedTeam(db, workspace);
      await seedReportEntries(db, workspace, DETAILED_MONDAY);
      await page.goto(DETAILED_WEEK);
      await expect(page.getByTestId("detailed-row")).toHaveCount(5);
      await snap(page, "reports-detailed", theme);
    });

    test(`reports detailed at 375 (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedTeam(db, workspace);
      await seedReportEntries(db, workspace, DETAILED_MONDAY);
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(DETAILED_WEEK);
      await expect(page.getByTestId("detailed-row")).toHaveCount(5);
      await snap(page, "reports-detailed-375", theme);
    });

    test(`reports with amounts, to an owner and a member (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedTeam(db, workspace);
      await seedReportEntries(db, workspace, SUMMARY_MONDAY);
      await seedProjectRate(db, workspace);
      for (const role of ["owner", "member"]) {
        await db`update workspace_members set role = ${role} where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;
        for (const width of [1280, 375]) {
          await page.setViewportSize({ width, height: 812 });
          for (const [report, path, rows] of [
            ["summary", REPORT_WEEK, "summary-group-row"],
            ["detailed", DETAILED_WEEK, "detailed-row"],
          ] as const) {
            await page.goto(path);
            await expect(page.getByTestId(rows).first()).toBeVisible();
            await snap(page, `reports-${report}-${role}-${width}`, theme);
          }
        }
      }
    });

    // CLK-22: the weekly grid over the same fixed past week as the summary shots.
    test(`reports weekly (${theme})`, async ({ page, db, workspace }) => {
      await seedCatalog(db, workspace);
      await seedTeam(db, workspace);
      await seedReportEntries(db, workspace);
      await page.goto(WEEKLY_WEEK);
      await snap(page, "reports-weekly", theme);
    });

    test(`reports weekly by user, with members without time (${theme})`, async ({ page, db, workspace, addMember }) => {
      await seedCatalog(db, workspace);
      await seedTeam(db, workspace);
      await seedReportEntries(db, workspace);
      await addMember("Ivy Idle");
      await page.goto(`${WEEKLY_WEEK}&group=user&idle=1`);
      await snap(page, "reports-weekly-users", theme);
    });

    test(`reports weekly, 375 (${theme})`, async ({ page, db, workspace }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await seedCatalog(db, workspace);
      await seedTeam(db, workspace);
      await seedReportEntries(db, workspace);
      await page.goto(WEEKLY_WEEK);
      await snap(page, "reports-weekly-375", theme);
    });

    // The name column is opaque over the days that scroll under it, in the header, a hovered row and the totals.
    test(`reports weekly, 375, scrolled to the last day (${theme})`, async ({ page, db, workspace }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await seedCatalog(db, workspace);
      await seedTeam(db, workspace);
      await seedReportEntries(db, workspace);
      await page.goto(WEEKLY_WEEK);
      const grid = page.getByTestId("weekly-grid").locator('[data-slot="table-container"]');
      await scrollToEnd(grid);
      await page.getByTestId("weekly-row").nth(1).hover();
      // Hovering may scroll to reach the row: the shot is of the last day.
      await expect.poll(() => isAtEnd(grid)).toBe(true);
      await snap(page, "reports-weekly-375-scrolled", theme);
    });

    test(`reports weekly, empty (${theme})`, async ({ page }) => {
      await page.goto(WEEKLY_WEEK);
      await snap(page, "reports-weekly-empty", theme);
    });

    test(`profile (${theme})`, async ({ page }) => {
      await page.goto("/profile");
      await snap(page, "profile", theme);
    });

    // CLK-405: the card is below the fold, and the shell scrolls inside its own area, so the page's shot never holds it.
    test(`profile, your data (${theme})`, async ({ page }) => {
      await page.goto("/profile");
      await settle(page);
      await expect(page.getByRole("form", { name: "Your data" })).toHaveScreenshot(`profile-data-${theme}.png`);
    });

    // CLK-448: the way to the deletion page, below the fold like the card above.
    test(`profile, delete your account (${theme})`, async ({ page }) => {
      await page.goto("/profile");
      await settle(page);
      await expect(page.getByRole("region", { name: "Delete your account" })).toHaveScreenshot(`profile-delete-${theme}.png`);
    });

    for (const [name, width] of [["account-delete", 1440], ["account-delete-375", 375]] as const) {
      test(`delete my account at ${width} (${theme})`, async ({ page, db, workspace }) => {
        await seedTeams(db, workspace);
        await page.setViewportSize({ width, height: 800 });
        await page.goto("/account/delete");
        await expect(page.getByRole("listitem")).toHaveCount(3);
        await snap(page, name, theme);
      });
    }

    test(`delete my account, blocked by a shared workspace (${theme})`, async ({ page, db, workspace, addMember }) => {
      await seedTeams(db, workspace);
      await addMember("Mia Chen");
      await page.goto("/account/delete");
      await expect(page.getByRole("region", { name: "First, sort out the workspaces you share" })).toBeVisible();
      await snap(page, "account-delete-blocked", theme);
    });

    // System pages (CLK-207). The unknown URL is the root not-found, with no shell around it.
    test(`not found, root, 1440 (${theme})`, async ({ page }) => {
      await page.goto("/this-page-does-not-exist");
      await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
      await snap(page, "not-found-root", theme);
    });

    test(`not found, root, 375 (${theme})`, async ({ page }) => {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto("/this-page-does-not-exist");
      await expect(page.getByRole("heading", { level: 1, name: "Page not found" })).toBeVisible();
      await snap(page, "not-found-root-375", theme);
    });

    test(`app page error inside the shell (${theme})`, async ({ page, db }) => {
      // A real server error: the tracker's query fails while the shell's own queries still work. The table is put back before the next test.
      await db.unsafe('alter table "time_entries" rename to "time_entries_gone"');
      try {
        await page.goto("/tracker");
        await expect(page.getByTestId("error-digest")).toBeVisible();
        // The digest differs on every run and so does its width: pin it to a fixed string for the shot.
        await page.getByTestId("error-digest").evaluate((el) => (el.textContent = "1234567890"));
        await snap(page, "app-error", theme);
      } finally {
        await db.unsafe('alter table "time_entries_gone" rename to "time_entries"');
      }
    });

    // CLK-406: one fixed past week, the owner's alone: the teammate's hours that seedReportEntries adds must not show.
    for (const [name, size] of [["my-week", null], ["my-week-375", { width: 375, height: 812 }]] as const) {
      test(`${name} (${theme})`, async ({ page, db, workspace }) => {
        await seedCatalog(db, workspace);
        await seedTeam(db, workspace);
        await seedReportEntries(db, workspace);
        await db`insert into time_entries (workspace_id, user_id, started_at, ended_at, duration_seconds)
          values (${workspace.id}, ${workspace.userId}, '2026-03-13T09:00:00Z', '2026-03-13T09:40:00Z', 2400)`;
        if (size) await page.setViewportSize(size);
        await page.goto("/dashboard?week=2026-03-09");
        await expect(page.getByTestId("my-week-project")).toHaveCount(4);
        await snap(page, name, theme);
      });
    }

    test(`my-week, empty week (${theme})`, async ({ page }) => {
      await page.goto("/dashboard?week=2026-03-09");
      await expect(page.getByTestId("my-week-empty")).toBeVisible();
      await snap(page, "my-week-empty", theme);
    });

    for (const screen of LOADING_SCREENS) {
      test(`loading skeleton: ${screen.name} (${theme})`, async ({ page, db, workspace }) => {
        await seedCatalog(db, workspace);
        await seedTeam(db, workspace);
        await snapLoading(page, screen, theme);
      });
    }

    test.describe("signed out", () => {
      test.use({ storageState: SIGNED_OUT.storageState });

      test(`login (${theme})`, async ({ page }) => {
        await page.goto("/login");
        await snap(page, "login", theme);
      });

      test(`signup (${theme})`, async ({ page }) => {
        await page.goto("/signup");
        // The shot jumps animations to their end: taken before the scripts run, it would show the late-scripts sentence.
        await expect(page.getByTestId("late-scripts")).toHaveCount(0);
        await snap(page, "signup", theme);
      });

      test(`my account is deleted (${theme})`, async ({ page }) => {
        await page.goto("/account/deleted");
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await snap(page, "account-deleted", theme);
      });

      // CLK-451.
      for (const name of ["privacy", "terms"]) {
        for (const width of [1440, 375]) {
          test(`${name} page at ${width} (${theme})`, async ({ page }) => {
            await page.setViewportSize({ width, height: 800 });
            await page.goto(`/${name}`);
            await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
            await snap(page, width === 1440 ? name : `${name}-${width}`, theme);
          });
        }
      }

      // CLK-100. The pictures load when they come near the screen, so each one is shown before the full-page shot.
      for (const width of [1440, 768, 375]) {
        test(`landing page at ${width} (${theme})`, async ({ page }) => {
          await page.setViewportSize({ width, height: 800 });
          await page.goto("/");
          const pictures = page.locator("main figure img").filter({ visible: true });
          await expect(pictures).toHaveCount(3);
          for (const picture of await pictures.all()) {
            await picture.scrollIntoViewIfNeeded();
            await expect.poll(() => picture.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);
          }
          await page.evaluate(() => window.scrollTo(0, 0));
          await snap(page, width === 1440 ? "landing" : `landing-${width}`, theme);
        });
      }
    });
  });
}
