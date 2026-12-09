import { describe, expect, it } from "vitest";
import { stripBidiControls } from "./text";

const OVERRIDES = ["\u202A", "\u202B", "\u202C", "\u202D", "\u202E", "\u2066", "\u2067", "\u2068", "\u2069"];

describe("stripBidiControls", () => {
  it.each(OVERRIDES)("removes U+%s", (c) => {
    expect(stripBidiControls(`a${c}b`)).toBe("ab");
  });

  it("removes every override and isolate in one string", () => {
    expect(stripBidiControls(OVERRIDES.join("x"))).toBe("xxxxxxxx");
  });

  it("cleans the complaint's string and keeps everything legitimate in it", () => {
    expect(stripBidiControls("😀 مرحبا שלום 𝕏 \u202Eevil")).toBe("😀 مرحبا שלום 𝕏 evil");
  });

  it("keeps Arabic and Hebrew text", () => {
    expect(stripBidiControls("مرحبا بالعالم")).toBe("مرحبا بالعالم");
    expect(stripBidiControls("שלום עולם")).toBe("שלום עולם");
  });

  it("keeps emoji ZWJ sequences and variation selectors", () => {
    const family = "👨\u200D👩\u200D👧\u200D👦";
    expect(stripBidiControls(family)).toBe(family);
    expect(stripBidiControls("❤\uFE0F")).toBe("❤\uFE0F");
  });

  it("keeps the left-to-right and right-to-left marks", () => {
    expect(stripBidiControls("a\u200Eb\u200Fc")).toBe("a\u200Eb\u200Fc");
  });

  it("leaves text without controls alone", () => {
    expect(stripBidiControls("plain text")).toBe("plain text");
    expect(stripBidiControls("")).toBe("");
  });
});
