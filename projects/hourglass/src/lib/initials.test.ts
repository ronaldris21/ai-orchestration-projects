import { afterEach, describe, expect, it, vi } from "vitest";
import { initials } from "./initials";

const FLAG = "\u{1F1F2}\u{1F1FD}";
const FAMILY = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}\u200D\u{1F466}";
const THUMB_WITH_SKIN_TONE = "\u{1F44D}\u{1F3FD}";

describe("initials", () => {
  it("uses the first and last word", () => {
    expect(initials("Ana María Ruiz")).toBe("AR");
    expect(initials("hourglass")).toBe("H");
    expect(initials("  Ada   Lovelace ")).toBe("AL");
    expect(initials("álvaro ñandú")).toBe("ÁÑ");
  });

  it.each(["", "   "])("has a question mark for %j", (name) => {
    expect(initials(name)).toBe("?");
  });

  it.each([
    ["an emoji before a word", "😀 Smith", "😀S"],
    ["an emoji as the last word", "Ada 😀", "A😀"],
    ["an emoji joined to the word", "😀Smith", "😀"],
    ["an emoji alone", "😀", "😀"],
    ["two emoji words", "😀 🚀", "😀🚀"],
    ["a flag", `${FLAG} Team`, `${FLAG}T`],
    ["a joined family emoji", `${FAMILY} Home`, `${FAMILY}H`],
    ["a skin tone", `${THUMB_WITH_SKIN_TONE} Crew`, `${THUMB_WITH_SKIN_TONE}C`],
    ["a letter outside the basic plane", "𝒜da", "𝒜"],
  ])("keeps a whole character: %s", (_case, name, expected) => {
    expect(initials(name)).toBe(expected);
  });
});

describe("initials without Intl.Segmenter (Firefox before 125)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("loads, and cuts by code point", async () => {
    vi.stubGlobal("Intl", Object.create(Intl, { Segmenter: { value: undefined } }));
    vi.resetModules();
    expect(Intl.Segmenter).toBeUndefined();

    const { initials: withoutSegmenter } = await import("./initials");

    expect(withoutSegmenter("Ada Lovelace")).toBe("AL");
    expect(withoutSegmenter("\u{1F600} Smith")).toBe("\u{1F600}S");
  });
});
