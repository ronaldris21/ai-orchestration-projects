// CLK-297: what `rollback --env production --to` asks. The owner's cutover runbook quotes these texts (steps A3 and D3).
import { describe, expect, it, vi } from "vitest";
import { confirmRollback, rollbackSummary } from "./rollback-prompt";

const TARGET = "4a3e4dfab2b972197c6d83fc1e372c7ac2c378d2";
const OTHER = "0123456789abcdef0123456789abcdef01234567";
const facts = { current: OTHER, reason: "", target: TARGET, deployedAt: "2026-12-06T17:56:21.843Z", recorded: 11, builtFor: 5, tested: true };

describe("rollbackSummary", () => {
  it("matches runbook step D3 word for word", () => {
    expect(rollbackSummary(facts)).toBe(
      [
        "Production runs now: hourglass:0123456789ab",
        "It will be put on:   hourglass:4a3e4dfab2b9, last deployed 2026-12-06 17:56 UTC",
        "The database is not changed: it has 11 migrations, 4a3e4dfab2b9 was built for 5.",
      ].join("\n"),
    );
  });

  it("says why it doesn't know what production runs", () => {
    expect(rollbackSummary({ ...facts, current: "", reason: "no app-prod container" })).toMatch(/^Production runs now: unknown, no app-prod container\n/);
  });

  it("warns when the target was never tested on this database, and only then", () => {
    expect(rollbackSummary({ ...facts, tested: false }).split("\n").at(-1)).toBe("NOT TESTED on this database.");
    expect(rollbackSummary(facts)).not.toContain("NOT TESTED");
  });

  it("goes on without the numbers when the database doesn't answer", () => {
    expect(rollbackSummary({ ...facts, recorded: null }).split("\n")[2]).toBe("The database is not changed: its migrations could not be read");
  });
});

describe("confirmRollback", () => {
  it("refuses without a terminal, and doesn't ask", async () => {
    const ask = vi.fn(async () => "production");
    expect(await confirmRollback("summary", { isTTY: false, ask })).toBe(false);
    expect(ask).not.toHaveBeenCalled();
  });

  it("shows the summary, then the question", async () => {
    const ask = vi.fn(async () => "production");
    expect(await confirmRollback("summary", { isTTY: true, ask })).toBe(true);
    expect(ask).toHaveBeenCalledWith("summary\nType production to continue: ");
  });

  it.each(["", "y", "yes", "Production", "prod", "production please"])("only `production` goes on, not %j", async (answer) => {
    expect(await confirmRollback("summary", { isTTY: true, ask: async () => answer })).toBe(false);
  });
});
