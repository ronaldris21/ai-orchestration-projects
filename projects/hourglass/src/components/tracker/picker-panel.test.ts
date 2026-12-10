// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { CreateResult } from "@/app/(app)/tracker/picker-actions";
import { usePickerSearch } from "./picker-panel";

function deferredCreate() {
  let settle!: (r: CreateResult<string>) => void;
  const create = () => new Promise<CreateResult<string>>((resolve) => (settle = resolve));
  return { create, settle: (r: CreateResult<string>) => settle(r) };
}

describe("usePickerSearch", () => {
  it("clears the search box once the created name is chosen", async () => {
    const { create, settle } = deferredCreate();
    const { result } = renderHook(() => usePickerSearch(create, () => {}));
    act(() => result.current.setQuery("Brand"));
    let pending!: Promise<void>;
    act(() => void (pending = result.current.create("Brand")));
    await act(async () => {
      settle({ ok: true, value: "brand-id" });
      await pending;
    });
    expect(result.current.query).toBe("");
  });

  it("keeps text typed while the create was in flight", async () => {
    const { create, settle } = deferredCreate();
    const { result } = renderHook(() => usePickerSearch(create, () => {}));
    act(() => result.current.setQuery("Brand"));
    let pending!: Promise<void>;
    act(() => void (pending = result.current.create("Brand")));
    act(() => result.current.setQuery("Brand sprint"));
    await act(async () => {
      settle({ ok: true, value: "brand-id" });
      await pending;
    });
    expect(result.current.query).toBe("Brand sprint");
  });

  it("keeps the text and shows the error when the create fails", async () => {
    const { create, settle } = deferredCreate();
    const { result } = renderHook(() => usePickerSearch(create, () => {}));
    act(() => result.current.setQuery("Brand"));
    let pending!: Promise<void>;
    act(() => void (pending = result.current.create("Brand")));
    await act(async () => {
      settle({ ok: false, error: "Already exists" });
      await pending;
    });
    expect(result.current.query).toBe("Brand");
    expect(result.current.error).toBe("Already exists");
  });
});
