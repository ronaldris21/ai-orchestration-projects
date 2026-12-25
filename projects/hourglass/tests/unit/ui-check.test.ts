// CLK-311: a new screen can't skip the ui-check decision, the calendar keeps its awkward rows, and the copies don't drift.
import { readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { routeProblems } from "../e2e/ui-check/routes";
import { exempt, type Row, scenes } from "../e2e/ui-check/scenes";

const at = (file: string) => fileURLToPath(new URL(`../../${file}`, import.meta.url));
const routes = readdirSync(at("src/app/(app)"), { recursive: true, encoding: "utf8" })
  .filter((f) => /(^|\/)(page\.tsx|route\.ts)$/.test(f))
  .map((f) => `/${dirname(f).replace(/\([^/]*\)\/?/g, "")}`);
const calendar = scenes.filter((s) => s.path.startsWith("/calendar"));

const minute = (r: Row) => Number(r.time.slice(0, 2)) * 60 + Number(r.time.slice(3));
const end = (r: Row) => minute(r) + r.minutes;
const overlap = (a: Row, b: Row) => a !== b && a.day === b.day && minute(a) < end(b) && minute(b) < end(a);
/** The shapes a calendar has hidden or covered before; returns the ones no scene holds. */
function missingShapes(rows: Row[]): string[] {
  const short = rows.filter((r) => r.minutes <= 5);
  const touching = short.some((s) => rows.some((r) => r.day === s.day && r.minutes > 5 && (minute(r) === end(s) || end(r) === minute(s))));
  const three = short.some((a) => short.some((b) => b.day === a.day && minute(b) === end(a) && short.some((c) => c.day === b.day && minute(c) === end(b))));
  const long = rows.filter((r) => r.minutes >= 30);
  const pair = long.some((a) => long.some((b) => overlap(a, b)));
  return [...(touching ? [] : ["short touching long"]), ...(three ? [] : ["three short in a row"]), ...(pair ? [] : ["two long overlapping"])];
}

describe("routes", () => {
  it("has scenes or a reasoned exemption for every route, and scenes for /calendar", () => {
    expect(routes).toContain("/calendar");
    expect(routeProblems(routes, scenes, exempt, ["/calendar"])).toEqual([]);
  });

  it("names a route with neither, a stale or empty exemption, and a required route that is exempt or has no scenes", () => {
    expect(routeProblems(["/a", "/b", "/c"], [{ path: "/a?x=1" }], { "/b": " ", "/gone": "old" }, ["/a", "/b", "/d"])).toEqual([
      "/c: no scenes and no exemption",
      "/b: exempt without a reason",
      "/gone: exempt, but there is no such route",
      "/b: can't be exempt",
      "/d: must have scenes",
    ]);
  });
});

describe("calendar scenes", () => {
  const rows = [...new Set(calendar.flatMap((s) => s.rows))];

  it("keeps the awkward rows", () => {
    expect(missingShapes(rows)).toEqual([]);
    expect(missingShapes(rows.filter((r) => r.minutes > 5))).toContain("short touching long");
    expect(missingShapes(rows.filter((r) => !/^(First|Second|Third) short$/.test(r.description)))).toContain("three short in a row");
    expect(missingShapes(rows.filter((r) => !rows.some((o) => overlap(r, o) && r.minutes >= 30 && o.minutes >= 30)))).toContain("two long overlapping");
  });

  it("gives every row its own description, so a name in a group is one entry", () => {
    expect(new Set(rows.map((r) => r.description)).size).toBe(rows.length);
  });
});

it("copies the template folder byte for byte", () => {
  for (const file of ["ui-check.ts", "run-scenes.ts", "routes.ts", "ui-check.cases.ts"]) {
    const [copy, template] = [at(`tests/e2e/ui-check/${file}`), at(`../../ai-setup/templates/ui-check/${file}`)];
    expect(readFileSync(copy, "utf8"), `copy ai-setup/templates/ui-check/${file} to tests/e2e/ui-check/`).toBe(readFileSync(template, "utf8"));
  }
});
