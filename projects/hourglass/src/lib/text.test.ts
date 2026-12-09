import { describe, expect, it } from "vitest";
import { stripBidiControls } from "./text";

const OVERRIDES = ["‪", "‫", "‬", "‭", "‮", "⁦", "⁧", "⁨", "⁩"];

describe("stripBidiControls", () => {
  it.each(OVERRIDES)("removes U+%s", (c) => {
    expect(stripBidiControls(`a${c}b`)).toBe("ab");
  });

  it("removes every override and isolate in one string", () => {
    expect(stripBidiControls(OVERRIDES.join("x"))).toBe("xxxxxxxx");
  });

  it("cleans the complaint's string and keeps everything legitimate in it", () => {
    expect(stripBidiControls("😀 مرحبا שלום 𝕏 ‮evil")).toBe("😀 مرحبا שלום 𝕏 evil");
  });

  it("keeps Arabic and Hebrew text", () => {
    expect(stripBidiControls("مرحبا بالعالم")).toBe("مرحبا بالعالم");
    expect(stripBidiControls("שלום עולם")).toBe("שלום עולם");
  });

  it("keeps emoji ZWJ sequences and variation selectors", () => {
    const family = "👨‍👩‍👧‍👦";
    expect(stripBidiControls(family)).toBe(family);
    expect(stripBidiControls("❤️")).toBe("❤️");
  });

  it("keeps the left-to-right and right-to-left marks", () => {
    expect(stripBidiControls("a‎b‏c")).toBe("a‎b‏c");
  });

  it("leaves text without controls alone", () => {
    expect(stripBidiControls("plain text")).toBe("plain text");
    expect(stripBidiControls("")).toBe("");
  });
});
