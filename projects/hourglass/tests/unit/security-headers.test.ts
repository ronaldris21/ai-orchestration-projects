import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { PERMISSIONS_POLICY } from "../permissions-policy";

describe("next.config.ts headers", () => {
  it("sends one Permissions-Policy on every path", async () => {
    const rules = await nextConfig.headers!();
    const sent = rules.flatMap((rule) => rule.headers.filter((h) => h.key.toLowerCase() === "permissions-policy").map((h) => ({ source: rule.source, value: h.value })));
    expect(sent).toEqual([{ source: "/:path*", value: PERMISSIONS_POLICY }]);
  });
});
