// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import { FormatProvider } from "@/lib/format/provider";
import { ProjectsView } from "./projects-view";

vi.mock("@/app/(app)/projects/actions", () => ({}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }), usePathname: () => "/projects", useSearchParams: () => new URLSearchParams() }));

afterEach(cleanup);

const project = { id: "p1", name: "Alpha", color: "#2563eb", clientId: null, clientName: null, billableByDefault: true, archived: false, trackedSeconds: 0 };
const page = () =>
  render(
    createElement(
      FormatProvider,
      { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } } as never,
      createElement(ProjectsView, {
        projects: [project],
        list: { page: 1, pageCount: 1, pageSize: 50, count: 1 },
        clients: [],
        filter: { status: "active", search: "", client: "" },
        order: { sort: "name", dir: "asc" },
        canManage: true,
        nothingYet: false,
      }),
    ),
  );

/** A keyboard press: the control has focus, then is clicked. */
async function press(element: HTMLElement) {
  await act(async () => {
    element.focus();
    fireEvent.click(element);
  });
}

describe("ProjectsView: closing an edit", () => {
  it("returns focus to the pencil that opened it", async () => {
    page();
    const pencil = screen.getByRole("button", { name: "Edit Alpha" });
    await press(pencil);
    await press(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(pencil));
  });

  it("returns focus to \"More actions\" when its menu opened it", async () => {
    page();
    const more = screen.getByRole("button", { name: "More actions for Alpha" });
    await press(more);
    await press(await screen.findByRole("menuitem", { name: "Edit" }));
    await press(screen.getByRole("button", { name: "Cancel" }));
    await waitFor(() => expect(document.activeElement).toBe(more));
  });
});
