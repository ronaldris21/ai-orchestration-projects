// CLK-22: the weekly report's grid, week picker, grouping toggle and members without time.
import type postgres from "postgres";
import { createFormatter } from "../../src/lib/format/formatter";
import { DEFAULT_PREFERENCES } from "../../src/lib/format/preferences";
import { addDays, localDate, startOfLocalDay, startOfWeekDate } from "../../src/lib/time";
import { expect, test, type Workspace } from "./fixtures/account";

const timeZone = "UTC";
test.use({ timezoneId: timeZone });

/** A fixed past week (Monday 2026-03-09), so nothing seeded here depends on when the test runs. */
const WEEK = "/reports/weekly?from=2026-03-09&to=2026-03-15";

type Entry = { userId: string; day: number; hour: number; seconds: number; projectId: string | null };

async function seed(db: postgres.Sql, workspace: Workspace, otherId: string) {
  const [acme] = await db<{ id: string }[]>`insert into clients (workspace_id, name) values (${workspace.id}, 'Acme Co') returning id`;
  const [web, admin] = await db<{ id: string }[]>`
    insert into projects (workspace_id, client_id, name, color) values
      (${workspace.id}, ${acme!.id}, 'Website redesign', '#2563eb'),
      (${workspace.id}, null, 'Internal admin', '#ea580c') returning id`;
  const mine = workspace.userId;
  const entries: Entry[] = [
    { userId: mine, day: 9, hour: 9, seconds: 5400, projectId: web!.id },
    { userId: mine, day: 11, hour: 10, seconds: 3600 + 7, projectId: web!.id },
    { userId: mine, day: 11, hour: 15, seconds: 900, projectId: admin!.id },
    { userId: otherId, day: 10, hour: 23, seconds: 7200, projectId: web!.id }, // runs past midnight
  ];
  await db`insert into time_entries ${db(
    entries.map((e) => {
      const started = new Date(startOfLocalDay(`2026-03-${String(e.day).padStart(2, "0")}`, timeZone).getTime() + e.hour * 3_600_000);
      return {
        workspace_id: workspace.id,
        user_id: e.userId,
        project_id: e.projectId,
        started_at: started,
        ended_at: new Date(started.getTime() + e.seconds * 1000),
        duration_seconds: e.seconds,
      };
    }),
  )}`;
}

test("reports weekly: the tab opens this week, empty", async ({ page }) => {
  await page.goto("/reports/summary");
  await page.getByRole("link", { name: "Weekly" }).click();
  await expect(page).toHaveURL(/\/reports\/weekly$/);
  await expect(page).toHaveTitle("Weekly report · Hourglass");
  await expect(page.getByRole("link", { name: "Weekly" })).toHaveAttribute("aria-current", "page");
  const monday = startOfWeekDate(localDate(new Date(), timeZone), 1);
  const sunday = addDays(monday, 6);
  const fmt = createFormatter({ ...DEFAULT_PREFERENCES, timeZone });
  await expect(page.getByTestId("week-label")).toHaveText(`${fmt.date(monday)} – ${fmt.date(sunday, { year: true })}`);
  await expect(page.getByTestId("weekly-empty")).toContainText("No time tracked in this week");
  await expect(page.getByTestId("weekly-grid")).toHaveCount(0);
});

test("reports weekly: cells, row, column and grand totals, and the summary's total for that week", async ({ page, db, workspace, addMember }) => {
  const ada = await addMember("Ada Member");
  await seed(db, workspace, ada.userId);
  await page.goto(WEEK);

  await expect(page.getByTestId("week-label")).toHaveText("Mar 9 – Mar 15, 2026");
  await expect(page.getByRole("columnheader")).toHaveText(["Project", "Mon, Mar 9", "Tue, Mar 10", "Wed, Mar 11", "Thu, Mar 12", "Fri, Mar 13", "Sat, Mar 14", "Sun, Mar 15", "Total"]);
  const rows = page.getByTestId("weekly-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0).getByRole("rowheader")).toContainText("Internal admin");
  await expect(rows.nth(0).getByRole("cell")).toHaveText(["", "", "0:15:00", "", "", "", "", "0:15:00"]);
  await expect(rows.nth(1).getByRole("rowheader")).toContainText("Website redesign");
  await expect(rows.nth(1).getByRole("rowheader")).toContainText("Acme Co");
  await expect(rows.nth(1).getByRole("cell")).toHaveText(["1:30:00", "2:00:00", "1:00:07", "", "", "", "", "4:30:07"]);
  await expect(page.getByTestId("weekly-total-row").getByRole("cell")).toHaveText(["1:30:00", "2:00:00", "1:15:07", "", "", "", "", "4:45:07"]);
  await expect(page.getByTestId("weekly-total")).toHaveText("4:45:07");

  await page.goto("/reports/summary?from=2026-03-09&to=2026-03-15");
  await expect(page.getByTestId("summary-total")).toHaveText("4:45:07");
});

test("reports weekly: the week, its labels and the durations follow the user's preferences", async ({ page, db, workspace, addMember }) => {
  const ada = await addMember("Ada Member");
  await seed(db, workspace, ada.userId);
  await db`update "user" set week_start = 'sunday', date_format = 'DD/MM/YYYY', duration_format = 'decimal' where id = ${workspace.userId}`;
  await page.goto(WEEK);

  await expect(page.getByTestId("week-label")).toHaveText("8 Mar – 14 Mar 2026");
  await expect(page.getByRole("columnheader")).toHaveText(["Project", "Sun, 8 Mar", "Mon, 9 Mar", "Tue, 10 Mar", "Wed, 11 Mar", "Thu, 12 Mar", "Fri, 13 Mar", "Sat, 14 Mar", "Total"]);
  await expect(page.getByTestId("weekly-row").nth(1).getByRole("cell")).toHaveText(["", "1.50", "2.00", "1.00", "", "", "", "4.50"]);
  await expect(page.getByTestId("weekly-total-row").getByRole("cell")).toHaveText(["", "1.50", "2.00", "1.25", "", "", "", "4.75"]);
  await expect(page.getByTestId("weekly-total")).toHaveText("4.75");
});

test("reports weekly: previous and next move a week, and a filter stays on", async ({ page, db, workspace, addMember }) => {
  const ada = await addMember("Ada Member");
  await seed(db, workspace, ada.userId);
  await page.goto(WEEK);
  await page.waitForLoadState("networkidle"); // the controls only work once the page has hydrated

  await page.getByTestId("filter-project").click();
  await page.getByRole("option", { name: "Internal admin" }).click();
  await expect(page.getByTestId("weekly-total")).toHaveText("0:15:00");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(page.getByTestId("week-label")).toHaveText("Mar 2 – Mar 8, 2026");
  await expect(page.getByTestId("weekly-empty")).toContainText("No time matches these filters");
  await expect(page).toHaveURL(/from=2026-03-02&to=2026-03-08&group=project&project=/);

  await page.getByRole("button", { name: "Next week" }).click();
  await page.getByRole("button", { name: "Next week" }).click();
  await expect(page.getByTestId("week-label")).toHaveText("Mar 16 – Mar 22, 2026");
  await page.getByRole("button", { name: "Previous week" }).click();
  await expect(page.getByTestId("weekly-total")).toHaveText("0:15:00");

  // Enter in the description box applies it; it must not press a week or grouping button of the same form.
  await page.getByLabel("Description contains").fill("no such words");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("weekly-empty")).toContainText("No time matches these filters");
  await expect(page.getByTestId("week-label")).toHaveText("Mar 9 – Mar 15, 2026");
  await expect(page).toHaveURL(/group=project/);
});

test("reports weekly: grouping by user turns the rows into people, with members without time on request", async ({ page, db, workspace, addMember }) => {
  const ada = await addMember("Ada Member");
  await addMember("Ivy Idle");
  await seed(db, workspace, ada.userId);
  await page.goto(WEEK);
  await page.waitForLoadState("networkidle");
  const idle = page.getByLabel("Show members without time");
  await expect(idle).toHaveCount(0);

  await page.getByRole("group", { name: "Group by" }).getByRole("button", { name: "User" }).click();
  const rows = page.getByTestId("weekly-row");
  await expect(rows.getByRole("rowheader")).toHaveText(["Ada Member", "E2E Owner"]);
  await expect(page.getByRole("columnheader").first()).toHaveText("User");
  await expect(page.getByTestId("weekly-total")).toHaveText("4:45:07");

  await idle.check();
  await expect(rows.getByRole("rowheader")).toHaveText(["Ada Member", "E2E Owner", "Ivy Idle"]);
  await expect(rows.nth(2).getByRole("cell")).toHaveText(["", "", "", "", "", "", "", ""]);
  await expect(page.getByTestId("weekly-total")).toHaveText("4:45:07");
  await page.reload();
  await expect(idle).toBeChecked();
  await expect(rows).toHaveCount(3);
});

test("reports weekly: the grouping control keeps focus when changing it empties or fills the week", async ({ page, addMember }) => {
  await addMember("Ada Member");
  // Nobody has tracked anything: by user the members are the rows, by project there are none.
  await page.goto(`${WEEK}&group=user&idle=1`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByTestId("weekly-row")).toHaveCount(2);
  const grouping = page.getByRole("group", { name: "Group by" });

  const byProject = grouping.getByRole("button", { name: "Project" });
  await byProject.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("weekly-empty")).toBeVisible();
  await expect(byProject).toBeFocused();

  const byUser = grouping.getByRole("button", { name: "User" });
  await byUser.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("weekly-row")).toHaveCount(2);
  await expect(byUser).toBeFocused();
});

test("reports weekly: a member sees only their own time, whatever the URL asks for", async ({ page, db, workspace, addMember }) => {
  const ada = await addMember("Ada Member");
  await seed(db, workspace, ada.userId);
  await db`update workspace_members set role = 'member' where workspace_id = ${workspace.id} and user_id = ${workspace.userId}`;

  await page.goto(`${WEEK}&group=user&idle=1&team=${ada.userId}`);
  const rows = page.getByTestId("weekly-row");
  await expect(rows.getByRole("rowheader")).toHaveText(["E2E Owner"]);
  await expect(page.getByTestId("weekly-total")).toHaveText("2:45:07");
  await expect(page.getByLabel("Show members without time")).toHaveCount(0);
  await expect(page.getByTestId("filter-team")).toHaveCount(0);
  await expect(page.getByText("Ada Member")).toHaveCount(0);

  await page.goto(`${WEEK}&team=${ada.userId}`);
  await expect(page.getByTestId("weekly-total")).toHaveText("2:45:07");
});

test.describe("at 375", () => {
  // Tall enough that no assertion needs a vertical scroll, which could also scroll the grid sideways.
  test.use({ viewport: { width: 375, height: 1400 } });

  test("reports weekly: the names stay in view when the grid scrolls, and the week picker spans the page", async ({ page, db, workspace, addMember }) => {
    const ada = await addMember("Ada Member");
    await seed(db, workspace, ada.userId);
    await page.goto(WEEK);

    const form = (await page.getByRole("form", { name: "Report options" }).boundingBox())!;
    const week = (await page.getByRole("group", { name: "Week" }).boundingBox())!;
    expect([week.x, week.width]).toEqual([form.x, form.width]);

    const scroller = page.getByTestId("weekly-grid").locator('[data-slot="table-container"]');
    // Two whole days sit between the name and the total, and no third one shows in part.
    const days = () =>
      scroller.evaluate((el) => {
        const [name, ...rest] = [...el.querySelectorAll("thead th")].map((th) => th.getBoundingClientRect());
        const total = rest.pop()!;
        const inWindow = rest.filter((day) => day.right > name!.right + 1 && day.left < total.left - 1);
        return { shown: inWindow.length, cut: inWindow.filter((day) => day.left < name!.right - 1 || day.right > total.left + 1).length };
      });
    expect(await days()).toEqual({ shown: 2, cut: 0 });
    // The grid says which way more days are hidden: only ahead at rest, both ways in the middle, only behind at the end.
    const grid = page.getByTestId("weekly-grid");
    await expect(grid).toHaveAttribute("data-more-end", "");
    await expect(grid).not.toHaveAttribute("data-more-start", "");
    await scroller.evaluate((el) => el.scrollBy({ left: 100 }));
    await expect.poll(days).toEqual({ shown: 2, cut: 0 });
    await expect(grid).toHaveAttribute("data-more-start", "");
    await expect(grid).toHaveAttribute("data-more-end", "");
    await scroller.evaluate((el) => (el.scrollLeft = el.scrollWidth));
    expect(await scroller.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);
    await expect(grid).not.toHaveAttribute("data-more-end", "");
    const names = [page.getByRole("columnheader").first(), page.getByTestId("weekly-row").first().getByRole("rowheader"), page.getByTestId("weekly-total-row").getByRole("rowheader")];
    for (const name of names) {
      await expect(name).toBeInViewport({ ratio: 1 });
      // The days scroll under the name, not over it.
      const onTop = await name.evaluate((el) => {
        const box = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(box.right - 4, box.y + box.height / 2));
      });
      expect(onTop).toBe(true);
    }
    const grandTotal = page.getByTestId("weekly-total-row").getByRole("cell").last();
    await expect(grandTotal).toBeInViewport({ ratio: 1 });
  });
});
