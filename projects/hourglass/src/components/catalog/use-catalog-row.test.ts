// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useCatalogRow, useRowAction } from "./use-catalog-row";

afterEach(cleanup);

const words = { tried: "archive Acme", done: "Acme was archived" };
const lost = () => Promise.reject(new TypeError("Failed to fetch"));

describe("useRowAction", () => {
  it("shows a refusal's own message and does not report success", async () => {
    const onOk = vi.fn();
    const { result } = renderHook(() => useRowAction());
    act(() => result.current.run(words, async () => ({ ok: false, message: "Only admins can do that." }), onOk));
    await waitFor(() => expect(result.current.error).toBe("Only admins can do that."));
    expect(onOk).not.toHaveBeenCalled();
  });

  it("says a lost answer in the words of action-failure", async () => {
    const onOk = vi.fn();
    const { result } = renderHook(() => useRowAction());
    act(() => result.current.run(words, lost, onOk));
    await waitFor(() => expect(result.current.error).toBe("Couldn't confirm that Acme was archived: no answer from the server. Check your connection and try again."));
    expect(onOk).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.pending).toBe(false)); // the transition ends after the error is set
  });
});

describe("useCatalogRow", () => {
  it("keeps the rename open with what was typed when the answer is lost", async () => {
    const { result } = renderHook(() => useCatalogRow("Acme", lost));
    act(() => result.current.start());
    act(() => result.current.change("Acme Ltd"));
    act(() => result.current.save());
    await waitFor(() => expect(result.current.error).toBe("Couldn't confirm that Acme was renamed: no answer from the server. Check your connection and try again."));
    expect(result.current.editing).toBe(true);
    expect(result.current.draft).toBe("Acme Ltd");
  });
});
