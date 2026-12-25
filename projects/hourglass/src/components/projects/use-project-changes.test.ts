// @vitest-environment jsdom
import { act, cleanup, renderHook } from "@testing-library/react";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ArchiveStatus } from "@/server/catalog-common";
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
  actions.archiveProjectAction.mockReset().mockResolvedValue({ ok: true });
  actions.restoreProjectAction.mockReset().mockResolvedValue({ ok: true });
});
afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

/** The hook over a plain page: a search box and one menu button per listed row, as the table draws them. */
function onPage(status: ArchiveStatus) {
  const search = document.body.appendChild(document.createElement("input"));
  const list = document.body.appendChild(document.createElement("ul"));
  const draw = (rows: ProjectRowData[]) => {
    // A row that stays keeps its element, as React keeps it, so focus on it survives a reload.
    for (const item of [...list.children] as HTMLElement[]) if (!rows.some((p) => p.id === item.dataset.itemId)) item.remove();
    for (const p of rows) {
      if (list.querySelector(`[data-item-id="${p.id}"]`)) continue;
      const item = list.appendChild(document.createElement("li"));
      item.dataset.itemId = p.id;
      item.appendChild(document.createElement("button")).setAttribute("aria-label", `More actions for ${p.name}`);
    }
  };
  draw([alpha, beta]);
  const filter = (view: ArchiveStatus, q = "") => ({ status: view, search: q, client: "" });
  const hook = renderHook(({ rows, view }) => useProjectChanges(rows, { current: search }, view), { initialProps: { rows: [alpha, beta], view: filter(status) } });
  return {
    changes: () => hook.result.current,
    search,
    menu: (p: ProjectRowData) => list.querySelector<HTMLButtonElement>(`[data-item-id="${p.id}"] button`)!,
    /** The server's next answer: these rows, under this status filter and search. */
    reload(rows: ProjectRowData[], view: ArchiveStatus = status, q = "") {
      draw(rows);
      hook.rerender({ rows: [...rows], view: filter(view, q) });
    },
  };
}

describe("useProjectChanges: focus after a change", () => {
  it("goes to the neighbor's menu once the archived row has left", async () => {
    const page = onPage("active");
    page.menu(alpha).focus();
    await act(async () => void (await page.changes().archive(alpha)));
    page.reload([beta]);
    expect(document.activeElement).toBe(page.menu(beta));
  });

  it("asks for no move under All, where the row stays listed (B02)", async () => {
    const page = onPage("all");
    page.menu(alpha).focus();
    await act(async () => void (await page.changes().archive(alpha)));
    page.reload([{ ...alpha, archived: true }, beta]);
    (document.activeElement as HTMLElement).blur();
    page.reload([beta]); // much later, a search leaves the archived row out
    expect(document.activeElement).toBe(document.body);
  });

  it("stays where the person went while the request was on its way (B02)", async () => {
    const page = onPage("active");
    page.menu(alpha).focus();
    await act(async () => void (await page.changes().archive(alpha)));
    page.search.focus();
    page.reload([beta]);
    expect(document.activeElement).toBe(page.search);
  });

  it.each([
    ["refused", () => actions.archiveProjectAction.mockResolvedValue({ ok: false, message: "No." })],
    ["lost", () => actions.archiveProjectAction.mockRejectedValue(new TypeError("Failed to fetch"))],
  ])("drops the request when the action is %s", async (_, arrange) => {
    arrange();
    const page = onPage("active");
    await act(async () => void (await page.changes().archive(alpha).catch(() => undefined)));
    page.reload([beta]); // the row leaves for another reason
    expect(document.activeElement).toBe(document.body);
  });

  it("goes to the row an Undo brings back", async () => {
    const page = onPage("active");
    act(() => page.changes().archived(alpha));
    page.reload([beta]);
    await act(async () => page.changes().toasts[0]!.undo!());
    page.reload([alpha, beta]);
    expect(document.activeElement).toBe(page.menu(alpha));
  });

  it("goes to the search box when an Undo takes the row out of the Archived view", async () => {
    const page = onPage("active");
    act(() => page.changes().archived(alpha));
    page.reload([alpha], "archived"); // the person looks at the archive, then presses Undo
    await act(async () => page.changes().toasts[0]!.undo!());
    page.reload([], "archived");
    expect(document.activeElement).toBe(page.search);
  });
});

describe("useProjectChanges: Undo", () => {
  const press = async (page: ReturnType<typeof onPage>) => act(async () => page.changes().toasts.at(-1)!.undo!());

  it("can be pressed again when it got no answer", async () => {
    actions.restoreProjectAction.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    const page = onPage("active");
    act(() => page.changes().archived(alpha));
    await press(page);
    expect(page.changes().toasts.at(-1)!.undo).toBeTypeOf("function");
    await press(page);
    expect(actions.restoreProjectAction).toHaveBeenCalledTimes(2);
    expect(page.changes().toasts.at(-1)).toMatchObject({ kind: "info", text: "Restored Alpha." });
  });

  it("is not offered again by a page from before a deploy, which can never send it", async () => {
    actions.restoreProjectAction.mockRejectedValue(new UnrecognizedActionError("not found"));
    const page = onPage("active");
    act(() => page.changes().archived(alpha));
    await press(page);
    expect(page.changes().toasts.at(-1)).toMatchObject({ kind: "error" });
    expect(page.changes().toasts.at(-1)!.undo).toBeUndefined();
  });

  it("moves no focus later when its row stayed filtered out and the search is then cleared", async () => {
    const page = onPage("active");
    act(() => page.changes().archived(alpha));
    page.reload([], "active", "zzz");
    await press(page);
    page.reload([alpha, beta]); // "Clear search"
    expect(document.activeElement).toBe(document.body);
  });

  it("says an Undo that got no answer may have gone through, in the words of the other lists", async () => {
    actions.restoreProjectAction.mockRejectedValue(new TypeError("Failed to fetch"));
    const page = onPage("active");
    act(() => page.changes().archived(alpha));
    await act(async () => page.changes().toasts[0]!.undo!());
    expect(page.changes().toasts.at(-1)).toMatchObject({
      kind: "error",
      text: "Couldn't confirm that archiving Alpha was undone: no answer from the server. Check your connection and try again.",
    });
  });
});
