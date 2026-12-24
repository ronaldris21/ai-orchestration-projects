import { join } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { DB_BOUNDARY_MESSAGE, FORMAT_BOUNDARY_MESSAGE } from "../../eslint.config.mjs";

const root = join(import.meta.dirname, "../..");
const eslint = new ESLint({ cwd: root });

const ownFormatting = {
  "formatDuration from @/lib/time": 'import { formatDuration } from "@/lib/time";',
  "dayLabel from @/lib/time": 'import { dayLabel } from "@/lib/time";',
  "formatInTimeZone from date-fns-tz": 'import { formatInTimeZone } from "date-fns-tz";',
  "format from date-fns-tz": 'import { format } from "date-fns-tz";',
  "format from date-fns": 'import { format } from "date-fns";',
};

const screens = ["src/components/tracker/fixture.tsx", "src/app/(app)/fixture/page.tsx"];

async function errors(code: string, filePath: string, message: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: join(root, filePath) });
  return (result?.messages ?? []).filter((m) => m.message.includes(message)).map((m) => m.message);
}

describe("components format through @/lib/format only", { timeout: 30_000 }, () => {
  it.each(Object.entries(ownFormatting))("rejects %s in components and pages", async (_, code) => {
    for (const file of screens) expect(await errors(code, file, FORMAT_BOUNDARY_MESSAGE), file).toHaveLength(1);
  });

  it.each(Object.entries(ownFormatting))("allows %s inside src/lib", async (_, code) => {
    expect(await errors(code, "src/lib/format/fixture.ts", FORMAT_BOUNDARY_MESSAGE)).toEqual([]);
  });

  it("keeps the database boundary on the same files", async () => {
    for (const file of screens) expect(await errors('import { getDb } from "@/db/client";', file, DB_BOUNDARY_MESSAGE), file).toHaveLength(1);
  });

  it("leaves other helpers from the same modules alone", async () => {
    expect(await errors('import { localDate } from "@/lib/time";\nimport { fromZonedTime } from "date-fns-tz";', screens[0]!, FORMAT_BOUNDARY_MESSAGE)).toEqual([]);
  });
});
