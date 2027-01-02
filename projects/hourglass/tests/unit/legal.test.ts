// CLK-451: the privacy and terms text. It may only say what the product does: no word we can't back, nothing invented
// about who runs it, and every number in it is the number the code uses.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { UNDO_TOAST_MS } from "@/components/tracker/entry-toasts";
import * as config from "@/config/legal";
import { MAX_EXPORT_ENTRIES } from "@/lib/reports/csv";
import { STOP_MAX_AGE_MS } from "@/lib/stop-intent";
import { RETENTION_BOUND_MS } from "@/lib/tombstone-retention";
import { INVITE_TTL_MS } from "@/server/members";
import { UNDO_WINDOW_SECONDS } from "@/server/time-entries";
import { WORKSPACE_GRACE_DAYS } from "@/server/workspace-deletion";
import { backupsToPrune } from "../../scripts/lib/deploy/history";
import { MAIN_COMPOSE, loadInfra, servicesOf } from "./helpers/compose-yaml";

const UNBACKED = /certif|compli(ant|ance|es|ed)|guarant|encrypt|bank[\s-]?grade|100\s?(%|percent)/i;
const at = (file: string) => fileURLToPath(new URL(`../../${file}`, import.meta.url));
const read = (file: string) => readFileSync(at(file), "utf8");

/** Every string in a value, however deep. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value && typeof value === "object") return Object.values(value).flatMap(strings);
  return [];
}
const unbacked = (words: string[]) => words.filter((w) => UNBACKED.test(w));

const NOBODY = { ...config.LEGAL, operator: null, contact: null, country: null, hosting: null, law: null };
const SOMEBODY = { ...config.LEGAL, operator: "Acme Ltd", contact: "privacy@acme.test", country: "Ruritania", hosting: "A rack in a cellar", law: "The courts of Ruritania" };
const allWords = () => strings([config, config.privacySections(SOMEBODY), config.termsSections(SOMEBODY)]);

describe("words we can't back", () => {
  it("are in no sentence of the pages or the sign-up line", () => {
    expect(allWords().length).toBeGreaterThan(40);
    expect(unbacked(allWords())).toEqual([]);
  });

  it.each(["GDPR compliant", "Certified secure", "We guarantee it", "Encrypted at rest", "bank-grade security", "100% private", "In compliance with the law"])(
    "would be caught: %s",
    (claim) => expect(unbacked([claim])).toEqual([claim]),
  );
});

describe("what the owner has not decided", () => {
  it("shows as not set, never as an empty or made-up value", () => {
    const words = strings([config.privacySections(NOBODY), config.termsSections(NOBODY)]);
    for (const label of ["Run by", "Contact address", "Country", "Hosting", "Law and courts for a dispute"]) expect(words).toContain(`${label}: Not set yet`);
    for (const word of words) {
      expect(word.trim()).not.toBe("");
      expect(word).not.toMatch(/null|undefined|:\s*\.?$/);
    }
  });

  it("leaves no gap in the shipped pages once they stop being a draft", () => {
    if (!config.LEGAL.draft) expect(strings([config.PRIVACY, config.TERMS]).join(" ")).not.toContain("Not set yet");
    expect(config.PRIVACY).toEqual(config.privacySections(config.LEGAL));
    expect(config.TERMS).toEqual(config.termsSections(config.LEGAL));
  });

  it("shows the law that applies once it is set", () => {
    expect(strings(config.termsSections(SOMEBODY))).toContain("Law and courts for a dispute: The courts of Ruritania");
  });

  it("shows a value once it is set, on both pages", () => {
    for (const sections of [config.privacySections(SOMEBODY), config.termsSections(SOMEBODY)]) {
      const words = strings(sections);
      expect(words).toContain("Run by: Acme Ltd");
      expect(words).toContain("Contact address: privacy@acme.test");
      expect(words.filter((w) => /^(Run by|Contact address|Country|Hosting): Not set yet$/.test(w))).toEqual([]);
    }
  });
});

describe("the numbers in the text are the numbers in the code", () => {
  const text = strings([config.PRIVACY, config.TERMS]).join("\n");
  const backups = Array.from({ length: 30 }, (_, i) => `prod-20260101T0000${String(i).padStart(2, "0")}Z-abcdefabcdef.dump`);

  it.each([
    ["undo button on screen", `Undo button shows for ${UNDO_TOAST_MS / 1000} seconds`],
    ["deleted entry kept", `kept for ${UNDO_WINDOW_SECONDS} seconds`],
    ["purge of a deleted entry", `within ${RETENTION_BOUND_MS / 60_000} minutes`],
    ["invite life", `${INVITE_TTL_MS / 86_400_000} days`],
    ["deleted workspace kept", `is removed ${WORKSPACE_GRACE_DAYS} days later`],
    ["deleted workspace restored", "days later, unless the owner restores it before that"],
    ["stop cookie", `At most ${STOP_MAX_AGE_MS / 60_000} minutes`],
    ["last-workspace cookie life", "400 days after it was last set"],
    ["last-workspace cookie holds", "your user id and that workspace's id, for up to five people who use this browser"],
    ["download size", `${MAX_EXPORT_ENTRIES.toLocaleString("en-US")} entries`],
    ["backups kept", `${backups.length - backupsToPrune(backups).length} newest`],
  ])("%s: %s", (_what, words) => expect(text).toContain(words));

  // CLK-448: the page after a deletion says it in a word of its own.
  it("the page after a deletion names as many backups", () => {
    expect(backups.length - backupsToPrune(backups).length).toBe(10);
    expect(read("src/app/account/deleted/page.tsx")).toContain("We keep the ten most recent");
  });

  it("login life, the password notice and log size follow the settings they describe", () => {
    expect(read("src/app/(app)/actions.ts")).toContain("path: PASSWORD_CHANGED_PATH, maxAge: 60,");
    expect(text).toContain("1 minute");
    expect(read("src/server/auth.ts")).toContain("expiresIn: 60 * 60 * 24 * 30,");
    expect(text).toContain("30 days");
    const compose = read("infra/docker-compose.yml");
    expect(compose).toContain('options: { max-size: "10m", max-file: "5" }');
    expect(text).toContain("50 MB");
    // The sentence about the database's log is about production's. db-prod has no limit until CLK-101's cutover creates
    // its new container; CLK-101 changes this check and the sentence together, after its Phase 3.
    const dbProd = servicesOf(loadInfra(MAIN_COMPOSE).js)["db-prod"];
    expect(dbProd).toBeDefined();
    expect(dbProd).not.toHaveProperty("logging");
    expect(text).toContain("so old lines can stay for a long time");
  });
});

describe("sources", () => {
  it("every file named as the source of a statement exists", () => {
    const named = read("src/config/legal.ts").match(/(?:src|docs|scripts|infra)\/[\w./()-]+\.(?:tsx|ts|md|yml)/g) ?? [];
    expect(named.length).toBeGreaterThan(10);
    expect(named.filter((file) => !existsSync(at(file)))).toEqual([]);
  });
});

describe("the page parts", () => {
  it("name nothing of the product, so that they can move to another one", () => {
    for (const file of ["src/components/marketing/legal-page.tsx", "src/components/marketing/site-frame.tsx"]) {
      expect(read(file)).not.toMatch(/hourglass|timer|time entr|workspace|timesheet/i);
    }
  });
});
