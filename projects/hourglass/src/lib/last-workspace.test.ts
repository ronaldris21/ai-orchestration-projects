import { describe, expect, it } from "vitest";
import { lastWorkspace, withLastWorkspace } from "./last-workspace";

const person = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const W1 = "11111111-1111-4111-8111-111111111111";
const W2 = "22222222-2222-4222-8222-222222222222";

describe("the remembered workspaces", () => {
  it("keeps one per person, and the latest choice wins", () => {
    const text = withLastWorkspace(withLastWorkspace(withLastWorkspace(undefined, person(1), W1), person(2), W1), person(1), W2);

    expect(text).toBe(`${person(1)}=${W2}&${person(2)}=${W1}`);
    expect(lastWorkspace(text, person(1))).toBe(W2);
    expect(lastWorkspace(text, person(2))).toBe(W1);
    expect(lastWorkspace(text, person(3))).toBeNull();
  });

  it("holds five people: a sixth drops the one who chose longest ago", () => {
    let text = "";
    for (let n = 1; n <= 6; n++) text = withLastWorkspace(text, person(n), W1);

    expect(lastWorkspace(text, person(1))).toBeNull();
    expect([2, 3, 4, 5, 6].map((n) => lastWorkspace(text, person(n)))).toEqual([W1, W1, W1, W1, W1]);
  });

  it.each([undefined, "", "garbage", "%%%", `${person(1)}=`, `${person(1)}=not-a-uuid`, `${person(1)}=${W1}; drop`])(
    "answers null for %j",
    (raw) => {
      expect(lastWorkspace(raw, person(1))).toBeNull();
    },
  );

  it("reads text longer than five people need as empty", () => {
    const long = `${person(1)}=${W1}&junk=${"x".repeat(1000)}`;

    expect(lastWorkspace(long, person(1))).toBeNull();
    expect(withLastWorkspace(long, person(2), W2)).toBe(`${person(2)}=${W2}`);
  });

  it("drops what is not a workspace id when it writes", () => {
    expect(withLastWorkspace(`junk&${person(2)}=nope`, person(1), W1)).toBe(`${person(1)}=${W1}`);
  });
});
