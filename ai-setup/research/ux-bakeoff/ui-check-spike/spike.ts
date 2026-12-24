import { chromium } from "@playwright/test"; import postgres from "postgres";
import { browserLaunch } from "./lib/browser"; import { createMigratedThrowawayDb } from "./lib/db"; import { CI_E2E_SERVER } from "./lib/e2e-server"; import { startStandalone } from "./lib/server";
import { seed } from "../tests/e2e/ux-bench/seed";
import { inspect, outside } from "./ui-check.mjs";
const db = await createMigratedThrowawayDb("ci");
const out: string[] = []; const boxes: Record<string, unknown> = {};
try { const server = await startStandalone({ databaseUrl: db.url, ...CI_E2E_SERVER, quiet: true }); const sql = postgres(db.url, { max: 1, onnotice: () => {} });
  const { channel, launchOptions } = browserLaunch(); const browser = await chromium.launch({ channel, ...launchOptions });
  try {
    const base = { baseURL: server.url, locale: "en-US", timezoneId: "UTC", reducedMotion: "reduce" as const };
    const su = await browser.newContext(base); const seeded = await seed(await su.newPage(), sql); const { cookies } = await su.storageState(); await su.close();
    const rows = await sql<{ id: string; description: string; started_at: Date; min: number }[]>`select id, description, started_at, coalesce(duration_seconds,0)/60 as min from time_entries`;
    const week = (m: string) => { const a = +new Date(`${m}T00:00:00Z`); return rows.filter((r) => +r.started_at >= a && +r.started_at < a + 7 * 864e5); };
    const day = (m: string) => { const a = +new Date(`${m}T00:00:00Z`); return rows.filter((r) => +r.started_at >= a && +r.started_at < a + 864e5); };
    const v = seeded.vars as Record<string, string>;
    const scenes = [["typical week", `/calendar?view=week&date=${v.monday}`, week(v.monday!)], ["busy week", `/calendar?view=week&date=${v.heldMonday}`, week(v.heldMonday!)], ["packed day", `/calendar?view=day&date=${v.denseDay}`, day(v.denseDay!)], ["short beside long", `/calendar?view=week&date=${v.shortMonday}`, week(v.shortMonday!)]] as const;
    const t0 = Date.now(); let items = 0, groupsOpened = 0;
    await Promise.all([["desktop", 1440, 900], ["phone", 375, 812]].map(async ([vn, width, height]) => {
      const ctx = await browser.newContext({ ...base, viewport: { width: +width!, height: +height! }, storageState: { cookies, origins: [] } }); const page = await ctx.newPage();
      for (const [name, path, want] of scenes) {
        await page.goto(path); await page.locator('[data-entry-id]').first().waitFor(); await page.evaluate(() => document.fonts.ready);
        const byId = new Map(want.map((r) => [r.id, r])); items += want.length;
        const overlaps = (r: (typeof want)[number]) => want.some((o) => o.id !== r.id && +o.started_at < +r.started_at + r.min * 6e4 && +r.started_at < +o.started_at + o.min * 6e4);
        const found = await page.evaluate(inspect, { ids: want.map((r) => r.id), attr: "data-entry-id" }) as { id: string; problem: string | null }[];
        let inside = "";
        if (found.some((r) => r.problem === "missing")) { const groups = page.locator('[data-testid="calendar-stack"],[data-testid="calendar-group"],[data-testid="calendar-more"]');
          for (let i = 0, n = await groups.count(); i < n; i++) { groupsOpened++; await groups.nth(i).click({ timeout: 2000 }).catch((e: Error) => out.push(`${vn} / ${name} / group ${i} can't be clicked: ${/<[^>]{0,80}/.exec(e.message)?.[0] ?? ""}`)); await page.waitForTimeout(120); inside += (await page.locator('[role="dialog"],[role="menu"],[data-slot="popover-content"]').allInnerTexts()).join("\n") + "\n"; await page.keyboard.press("Escape"); await page.waitForTimeout(80); } }
        for (const r of found) { const e = byId.get(r.id)!; if (!r.problem) continue;
          if (r.problem === "missing") { const may = e.min < 15 || overlaps(e); const listed = inside.includes(e.description); if (may && listed) continue; r.problem = listed ? "only inside a group, though it is neither short nor overlapping" : "missing, also from every group"; }
          out.push(`${vn} / ${name} / ${e.description} (${e.min} min): ${r.problem.replace(/[0-9a-f-]{36}/g, (id: string) => byId.get(id)?.description ?? id)}`); }
      }
      await page.goto(`/calendar?view=week&date=${v.emptyMonday}`); await page.locator('[data-ux="time-grid"]').first().waitFor(); await page.waitForLoadState("networkidle");
      const slot = await page.evaluate(() => { const g = document.querySelector('[data-ux="time-grid"]')!, a = g.getBoundingClientRect(); for (const h of [...document.querySelectorAll('[data-ux="day-header"]')].reverse()) { const r = h.getBoundingClientRect(); for (const d of [120, 200, 280, 360]) { const x = r.left + r.width / 2, y = r.bottom + d; const t = x < innerWidth && y < Math.min(a.bottom, innerHeight) - 80 ? document.elementFromPoint(x, y) : null; if (t?.closest('[data-ux="time-grid"]') && !t.closest('[data-ux="entry-block"],[data-ux="day-header"],a,button')) return { x, y }; } } return null; });
      if (slot) await page.mouse.click(slot.x, slot.y);
      const dlg = page.getByRole("dialog"); const opened = await dlg.first().waitFor({ timeout: 2500 }).then(() => true, () => false);
      out.push(...(opened ? (await page.evaluate(outside, '[role="dialog"]')).map((c: string) => `${vn} / add dialog: "${c}" sticks out`) : [`${vn} / add dialog did not open`]));
      if (opened) { boxes[vn as string] = await dlg.first().evaluate((d) => ({ d: [d.getBoundingClientRect().left, d.getBoundingClientRect().right, d.scrollWidth, d.clientWidth], c: [...d.querySelectorAll("input,button")].map((c) => [c.getAttribute("aria-label") ?? (c as HTMLInputElement).type, c.getBoundingClientRect().left, c.getBoundingClientRect().right]) })); await page.screenshot({ path: `${process.env.SPIKE_SHOT}-${vn}.png` }); }
      await ctx.close();
    }));
    console.log(JSON.stringify({ ms: Date.now() - t0, items, groupsOpened, boxes, problems: out.sort() }, null, 1));
  } finally { await browser.close(); await sql.end(); await server.stop(); }
} finally { await db.drop(); }
