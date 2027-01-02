// Every better-auth endpoint says which way to sign in it needs (src/server/auth-routes.ts). One that is not in the list
// is refused, so this fails first when an update or a plugin brings a new one.
import { afterAll, describe, expect, it, vi } from "vitest";
import { getAuth } from "@/server/auth";
import { METHOD_OFF_CODE, ROUTE_NEEDS, signInMethodGuard } from "@/server/auth-routes";

vi.stubEnv("DATABASE_URL", "postgres://nobody:nothing@127.0.0.1:1/none");
vi.stubEnv("BETTER_AUTH_SECRET", "auth-routes-test-secret-0123456789abcdef");
vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3395");
vi.stubEnv("EMAIL_TRANSPORT", "");
afterAll(() => void vi.unstubAllEnvs());

describe("the list of better-auth's endpoints", () => {
  it("has each one, and nothing else", () => {
    const routes = Object.entries(getAuth().api).map(([name, endpoint]) => (endpoint as { path?: string }).path ?? name);
    expect(routes.length).toBeGreaterThan(30);
    expect(Object.keys(ROUTE_NEEDS).sort(), "say in ROUTE_NEEDS what a new endpoint needs, and delete one that is gone").toEqual([...new Set(routes)].sort());
  });

  it.each([{ path: "/new-route" }, { operationId: "newEndpoint" }, { path: "toString" }, {}])("refuses one that is not in it: %o", async (ctx) => {
    const [guard] = signInMethodGuard().hooks.before;
    expect(guard!.matcher(ctx as Parameters<typeof guard.matcher>[0])).toBe(true);
    await expect(guard!.handler({} as Parameters<typeof guard.handler>[0])).rejects.toMatchObject({ body: { code: METHOD_OFF_CODE } });
  });
});
