// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ProjectRowData } from "./projects-table";
import { useProjectChanges } from "./use-project-changes";

const actions = vi.hoisted(() => ({ archiveProjectAction: vi.fn(), restoreProjectAction: vi.fn() }));
vi.mock("@/app/(app)/projects/actions", () => actions);

const project = (name: string): ProjectRowData => ({
  id: name.toLowerCase(),
  name,
  color: "#2563eb",
  clientId: null,
  clientName: null,
  billableByDefault: true,
  archived: false,
  trackedSeconds: 0,
});
const alpha = project("Alpha");
const beta = project("Beta");

beforeEach(() => {
  actions.archiveProjectAction.mockResolvedValue({ ok: true });
  actions.restoreProjectAction.mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

/** The hook over a plain page: the search box it falls back to. */
function onPage() {
  const search = document.body.appendChild(document.createElement("input"));
  const hook = renderHook((rows: ProjectRowData[]) => useProjectChanges(rows, { current: search }), { initialProps: [alpha, beta] });
  return { hook, search };
}

describe("useProjectChanges", () => {
  it("says an Undo that got no answer may have gone through, in the words of the other lists", async () => {
    actions.restoreProjectAction.mockRejectedValue(new TypeError("Failed to fetch"));
    const { hook } = onPage();
    act(() => hook.result.current.archived(alpha));
    await act(async () => hook.result.current.toasts[0]!.undo!());
    expect(hook.result.current.toasts.at(-1)).toMatchObject({
      kind: "error",
      text: "Couldn't confirm that archiving Alpha was undone: no answer from the server. Check your connection and try again.",
    });
  });
});
