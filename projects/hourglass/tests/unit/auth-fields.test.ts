// CLK-471: better-auth's preference fields are made from the preference lists. They are written out here, so that a list
// that changes what is declared, or lets a request write one (`input`), fails.
import { describe, expect, expectTypeOf, it, vi } from "vitest";
import type { Auth } from "@/server/auth";

vi.mock("@/db/client", () => ({ getDb: () => ({}) }));

const preference = (defaultValue: string) => ({ type: "string", required: false, input: false, defaultValue });
type Stored = string | null | undefined;

describe("the fields better-auth keeps on a user", () => {
  it("are the time zone, the four preferences and the confirmation mark, in that order", async () => {
    vi.stubEnv("BETTER_AUTH_SECRET", "auth-fields-test-secret-0123456789ab");
    const { getAuth } = await import("@/server/auth");
    const fields = getAuth().options.user.additionalFields;
    expect(fields).toStrictEqual({
      timezone: { type: "string", required: false, defaultValue: "UTC", input: true },
      weekStart: preference("monday"),
      dateFormat: preference("MM/DD/YYYY"),
      timeFormat: preference("12h"),
      durationFormat: preference("full"),
      mustConfirmEmail: { type: "boolean", required: false, input: false, returned: false, defaultValue: false },
    });
    expect(Object.keys(fields)).toEqual(["timezone", "weekStart", "dateFormat", "timeFormat", "durationFormat", "mustConfirmEmail"]);
    vi.unstubAllEnvs();
  });

  it("keep their types on the session's user (checked by `pnpm typecheck`)", () => {
    type Kept = Pick<Auth["$Infer"]["Session"]["user"], "weekStart" | "dateFormat" | "timeFormat" | "durationFormat">;
    expectTypeOf<Kept>().toEqualTypeOf<{ weekStart: Stored; dateFormat: Stored; timeFormat: Stored; durationFormat: Stored }>();
  });
});
