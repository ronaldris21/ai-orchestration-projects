// CLK-161: a year of distinct descriptions leaves the Summary page small, and its rows still add up.
import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { signInNewPerson } from "./helpers";

// Its own person: the header lists every workspace of the signed-in one, and the worker's shared account has gained one
// (about 1 KB of page) from each test before this.
test.use({ timezoneId: "UTC", ...SIGNED_OUT });

const ENTRIES = 30_000;
const PROJECTS = 5;
const PAGE = "/reports/summary?from=2026-01-01&to=2026-12-31&group=project&sub=description";

test("reports: 30,000 distinct descriptions in a year send under 300 KB, and each group still adds up", async ({ page, db }) => {
  const { userId } = await signInNewPerson(page, db, { timezone: "UTC" });
  const [workspace] = await db<[{ id: string }]>`select workspace_id as id from workspace_members where user_id = ${userId}`;
  await db`
    insert into projects (workspace_id, name, color)
    select ${workspace.id}, 'Project ' || n, '#2563eb' from generate_series(1, ${PROJECTS}::int) n`;
  // Entry n goes to project n % (PROJECTS + 1), the last one being no project, and lasts 60 s more than n % 600.
  await db`
    with p as (select id, row_number() over (order by name) as place from projects where workspace_id = ${workspace.id})
    insert into time_entries (workspace_id, user_id, project_id, description, started_at, ended_at, duration_seconds)
    select ${workspace.id}, ${userId}, p.id, 'Work item ' || n, t, t + make_interval(secs => 60 + n % 600), 60 + n % 600
    from generate_series(1, ${ENTRIES}::int) n
      cross join lateral (select timestamptz '2026-01-01Z' + n * interval '17 minutes' as t) at
      left join p on p.place = n % (${PROJECTS}::int + 1)`;

  const answer = await page.request.get(PAGE);
  expect(answer.status()).toBe(200);
  const bytes = (await answer.body()).length;
  console.log(`CLK-161 summary page: ${bytes} bytes for ${ENTRIES} entries in ${PROJECTS + 1} groups`);
  expect(bytes).toBeLessThan(300_000);

  await page.goto(PAGE);
  await page.waitForLoadState("networkidle"); // the controls only work once the page has hydrated
  const group = page.getByTestId("summary-group-row").first();
  await group.getByRole("button").click();
  const rows = page.getByTestId("summary-child-row");
  await expect(rows).toHaveCount(51);
  await expect(rows.last()).toContainText("Other (4,950 entries)");
  await expect(rows.last()).toContainText("The export lists every description.");

  const toSeconds = (clock: string) => clock.split(":").reduce((n, part) => n * 60 + Number(part), 0);
  const shown = (await rows.getByTestId("summary-duration").allTextContents()).map(toSeconds);
  expect(shown.reduce((n, s) => n + s, 0)).toBe(toSeconds(await group.getByTestId("summary-duration").innerText()));
});
