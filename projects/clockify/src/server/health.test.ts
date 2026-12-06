import { describe, expect, it } from "vitest";
import { checkHealth } from "./health";

const info = { env: "testing", version: "abc1234" };

describe("checkHealth", () => {
  it("reports 200 and db ok when the ping resolves", async () => {
    const result = await checkHealth(async () => {}, info);
    expect(result).toEqual({ httpStatus: 200, body: { status: "ok", env: "testing", version: "abc1234", db: "ok" } });
  });

  it("reports 503 and db unreachable when the ping rejects", async () => {
    const result = await checkHealth(async () => {
      throw new Error("ECONNREFUSED");
    }, info);
    expect(result.httpStatus).toBe(503);
    expect(result.body).toEqual({ status: "degraded", env: "testing", version: "abc1234", db: "unreachable" });
  });

  it("reports 503 when the ping hangs past the timeout", async () => {
    const result = await checkHealth(() => new Promise(() => {}), { ...info, timeoutMs: 20 });
    expect(result.httpStatus).toBe(503);
  });
});
