// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAddedElsewhere } from "./added-notice";

let view = "";
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(view), usePathname: () => "/things" }));

afterEach(() => {
  cleanup();
  view = "";
});

const rows = (...names: string[]) => names.map((name) => ({ id: name, name }));
/** A list with "Beta" on it, after "Acme" was added and saved. */
function added() {
  const hook = renderHook(({ list }) => useAddedElsewhere(list), { initialProps: { list: rows("Beta") } });
  act(() => hook.result.current.note("  Acme "));
  return { hook, answer: (...names: string[]) => hook.rerender({ list: rows(...names) }) };
}

describe("useAddedElsewhere", () => {
  it("says so while the rows that follow the create leave it out", () => {
    const { hook, answer } = added();
    answer("Alpha", "Beta");
    expect(hook.result.current.elsewhere).toBe("Acme");
  });

  it("does not bring it back after the list has moved on", () => {
    const { hook, answer } = added();
    view = "page=2";
    answer("Zed");
    view = "";
    answer("Alpha", "Beta");
    expect(hook.result.current.elsewhere).toBeNull();
  });

  it.each([
    ["renamed", ["Acme Ltd", "Beta"]],
    ["archived", ["Beta"]],
  ])("stays quiet once the added row was on the page and is then %s", (_, after) => {
    const { hook, answer } = added();
    answer("Acme", "Beta");
    expect(hook.result.current.elsewhere).toBeNull();
    answer(...after);
    expect(hook.result.current.elsewhere).toBeNull();
  });
});
