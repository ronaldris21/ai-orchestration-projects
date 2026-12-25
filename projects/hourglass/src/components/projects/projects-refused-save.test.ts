// @vitest-environment jsdom
// CLK-397: every save on the Projects page that is refused over the page's workspace says so, keeps what was typed and
// reloads nothing.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import { FormatProvider } from "@/lib/format/provider";
import { refusingAction, removeShell, WHY } from "../../../tests/unit/helpers/refused-save";
import { ProjectsView } from "./projects-view";

const actions = vi.hoisted(() => ({
  archiveProjectAction: vi.fn(),
  restoreProjectAction: vi.fn(),
  createProjectAction: vi.fn(),
  updateProjectAction: vi.fn(),
  createClientInlineAction: vi.fn(),
}));
vi.mock("@/app/(app)/projects/actions", () => actions);
const router = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => router,
  usePathname: () => "/projects",
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  removeShell();
});

const alpha = { id: "p1", name: "Alpha", color: "#2563eb", clientId: null, clientName: null, billableByDefault: true, archived: false, trackedSeconds: 0 };

const show = (archived = false) =>
  render(
    createElement(
      FormatProvider,
      { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } } as never,
      createElement(ProjectsView, {
        projects: [{ ...alpha, archived }],
        list: { page: 1, pageCount: 1, pageSize: 50, count: 1 },
        clients: [],
        filter: { status: "all", search: "", client: "" },
        order: { sort: "name", dir: "asc" },
        canManage: true,
        nothingYet: false,
      }),
    ),
  );

async function press(element: HTMLElement) {
  await act(async () => {
    element.focus();
    fireEvent.click(element);
  });
}

const button = (name: string | RegExp) => screen.getByRole("button", { name });
const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const says = (text: string) => waitFor(() => expect(document.body.textContent).toContain(`${text}, ${WHY}`));

async function fromMenu(item: string) {
  await press(button("More actions for Alpha"));
  await press(await screen.findByRole("menuitem", { name: item }));
}

describe("a refused save on Projects", () => {
  afterEach(() => expect(router.refresh).not.toHaveBeenCalled());

  it("creating keeps the dialog with the typed name", async () => {
    actions.createProjectAction.mockImplementation(refusingAction());
    show();
    await press(button("Create project"));
    fireEvent.change(field("Project name"), { target: { value: "Beta" } });
    await press(within(screen.getByRole("dialog")).getByRole("button", { name: "Create" }));
    await says("Couldn't create Beta");
    expect(field("Project name").value).toBe("Beta");
  });

  it("saving an edit keeps the typed name", async () => {
    actions.updateProjectAction.mockImplementation(refusingAction());
    show();
    await press(button("Edit Alpha"));
    fireEvent.change(field("Project name"), { target: { value: "Alpha two" } });
    await press(button("Save"));
    await says("Couldn't save Alpha two");
    expect(field("Project name").value).toBe("Alpha two");
  });

  it("adding a client from the dialog keeps both names", async () => {
    actions.createClientInlineAction.mockImplementation(refusingAction());
    show();
    await press(button("Create project"));
    fireEvent.change(field("Project name"), { target: { value: "Beta" } });
    fireEvent.change(screen.getByLabelText("Client"), { target: { value: "__new__" } });
    fireEvent.change(field("New client name"), { target: { value: "Globex Ltd" } });
    await press(button("Add client"));
    await says("Couldn't add Globex Ltd");
    expect([field("Project name").value, field("New client name").value]).toEqual(["Beta", "Globex Ltd"]);
  });

  it.each([
    ["Archive", "archiveProjectAction", false, "Couldn't archive Alpha"],
    ["Restore", "restoreProjectAction", true, "Couldn't restore Alpha"],
  ] as const)("%s says so on the row", async (item, action, archived, text) => {
    actions[action].mockImplementation(refusingAction());
    show(archived);
    await fromMenu(item);
    await says(text);
  });

  it("the Undo of an archive says so", async () => {
    actions.archiveProjectAction.mockResolvedValue({ ok: true });
    actions.restoreProjectAction.mockImplementation(refusingAction());
    show();
    await fromMenu("Archive");
    await press(await screen.findByRole("button", { name: "Undo" }));
    await says("Couldn't undo archiving Alpha");
  });
});
