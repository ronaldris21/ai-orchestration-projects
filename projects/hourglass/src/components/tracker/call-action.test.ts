// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { createElement, type PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createEntryAction } from "@/app/(app)/tracker/actions";
import { deleteEntryAction, restoreEntryAction } from "@/app/(app)/tracker/entry-actions";
import { createPickerProjectAction, createPickerTagAction } from "@/app/(app)/tracker/picker-actions";
import { call } from "./call-action";
import { createManualEntry } from "./create-manual-entry";
import { PickerCatalogProvider, usePickerCatalog } from "./picker-catalog";
import { useEntryActions } from "./use-entry-actions";

vi.mock("@/app/(app)/tracker/actions", () => ({ createEntryAction: vi.fn() }));
vi.mock("@/app/(app)/tracker/entry-actions", () => ({ deleteEntryAction: vi.fn(), restoreEntryAction: vi.fn() }));
vi.mock("@/app/(app)/tracker/picker-actions", () => ({ createPickerProjectAction: vi.fn(), createPickerTagAction: vi.fn() }));

const show = (id: string, name: string) => (document.body.innerHTML = `<div data-workspace="${id}" data-workspace-name="${name}"></div>`);
const refused = (digest: string) => Object.assign(new Error("hidden"), { digest });

const OTHER = "That didn't go through: this page shows Acme, but you are now in another workspace. If you switched in another tab, switch back there and try again. Otherwise reload the page.";
const NO_SERVER = "Couldn't reach the server. Try again.";

beforeEach(() => void show("w1", "Acme"));
afterEach(cleanup);

describe("call", () => {
  it("says why the page's workspace got it refused", async () => {
    expect(await call(() => Promise.reject(refused("WORKSPACE_CHANGED")))).toEqual({ ok: false, code: "other_workspace", error: OTHER });
    expect(await call(() => Promise.reject(refused("WORKSPACE_MISSING")))).toEqual({
      ok: false,
      code: "other_workspace",
      error: "That didn't go through: Hourglass couldn't tell which workspace this page shows. Reload the page and try again. If this comes back, a browser extension may be blocking it.",
    });
    const whileSwitching = async () => {
      show("w2", "Beta");
      throw refused("WORKSPACE_CHANGED");
    };
    expect(await call(whileSwitching)).toEqual({
      ok: false,
      code: "other_workspace",
      error: "That didn't go through: your change of workspace was not confirmed yet. Check the workspace name and try again. If this comes back, reload the page.",
    });
  });

  it("answers everything else as before", async () => {
    const failed = { ok: false, code: "conflict", error: NO_SERVER };
    expect(await call(() => Promise.reject(new TypeError("Failed to fetch")))).toEqual(failed);
    expect(await call(() => Promise.reject(refused("123")))).toEqual(failed);
    expect(await call(async () => undefined as never)).toEqual(failed);
    const answer = { ok: false, code: "invalid", error: "why", field: "startAt" } as const;
    expect(await call(async () => answer)).toBe(answer);
  });
});

describe("a refusal over the workspace elsewhere on the tracker", () => {
  it("reaches the manual entry form in the same words", async () => {
    const entry = { description: "x", billable: false, startAt: new Date(0), endAt: new Date(1), project: null, tags: [], confirmed: false };
    vi.mocked(createEntryAction).mockRejectedValue(refused("WORKSPACE_CHANGED"));
    expect(await createManualEntry(entry)).toEqual({ ok: false, error: OTHER });
    vi.mocked(createEntryAction).mockRejectedValue(new TypeError("Failed to fetch"));
    expect(await createManualEntry(entry)).toEqual({ ok: false, error: NO_SERVER });
  });

  it("reaches the pickers in the same words, and adds nothing to them", async () => {
    vi.mocked(createPickerProjectAction).mockRejectedValue(refused("WORKSPACE_CHANGED"));
    vi.mocked(createPickerTagAction).mockRejectedValue(refused("WORKSPACE_CHANGED"));
    const wrapper = ({ children }: PropsWithChildren) => createElement(PickerCatalogProvider, { projects: [], tags: [], canCreateProject: true } as never, children);
    const { result } = renderHook(usePickerCatalog, { wrapper });
    expect(await result.current.createProject("Site")).toMatchObject({ ok: false, error: OTHER });
    expect(await result.current.createTag("design")).toMatchObject({ ok: false, error: OTHER });
    expect(result.current).toMatchObject({ projects: [], tags: [] });
  });

  it("is what a refused Undo says", async () => {
    vi.mocked(deleteEntryAction).mockResolvedValue({ ok: true, value: { undoToken: "t" } } as never);
    vi.mocked(restoreEntryAction).mockRejectedValue(refused("WORKSPACE_CHANGED"));
    const { result } = renderHook(useEntryActions);
    await act(async () => result.current.actions.remove({ id: "a" }));
    await act(async () => result.current.toasts[0]!.undo!());
    expect(result.current.toasts.at(-1)).toMatchObject({ kind: "error", text: OTHER });
  });
});
