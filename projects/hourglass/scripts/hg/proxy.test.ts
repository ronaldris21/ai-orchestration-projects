import { describe, expect, it } from "vitest";
import { dialHost } from "./proxy";

describe("dialHost (CLK-181)", () => {
  it("dials a name at 127.0.0.1, because Node can't resolve *.localhost", () => {
    expect(dialHost("hourglass.localhost")).toBe("127.0.0.1");
  });

  it("dials a loopback literal as itself, without brackets", () => {
    expect(dialHost("127.0.0.1")).toBe("127.0.0.1");
    expect(dialHost("localhost")).toBe("localhost");
    expect(dialHost("[::1]")).toBe("::1");
  });
});
