// @vitest-environment jsdom
// CLK-397: every save on the Clients page that is refused over the page's workspace says so, keeps what was typed and
// reloads nothing.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refusingAction, removeShell, WHY } from "../../../tests/unit/helpers/refused-save";
import { ClientsView, type ClientRowData } from "./clients-view";

const actions = vi.hoisted(() => ({
  addClientAction: vi.fn(),
  archiveClientAction: vi.fn(),
  deleteClientAction: vi.fn(),
  renameClientAction: vi.fn(),
  restoreClientAction: vi.fn(),
  undoArchiveClientAction: vi.fn(),
}));
vi.mock("@/app/(app)/clients/actions", () => actions);
const router = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => router,
  usePathname: () => "/clients",
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  removeShell();
});

const acme: ClientRowData = { id: "c1", name: "Acme", archived: false, activeProjects: 0 };
const archived: ClientRowData = { ...acme, archived: true };
const withProjects: ClientRowData = { ...archived, archivedWith: { stamp: "s1", count: 2 } };

const show = (client: ClientRowData) =>
  render(createElement(ClientsView, { clients: [client], list: { page: 1, pageCount: 1, pageSize: 50, count: 1 }, status: "all", search: "", canManage: true }));

async function press(element: HTMLElement) {
  await act(async () => {
    element.focus();
    fireEvent.click(element);
  });
}

const button = (name: string) => screen.getByRole("button", { name });

async function fromMenu(item: string) {
  await press(button("More actions for Acme"));
  await press(await screen.findByRole("menuitem", { name: item }));
}

const inDialog = () => within(screen.getByRole("dialog"));
const says = (text: string) => waitFor(() => expect(document.body.textContent).toContain(`${text}, ${WHY}`));

describe("a refused save on Clients", () => {
  afterEach(() => expect(router.refresh).not.toHaveBeenCalled());

  it("adding keeps the typed name", async () => {
    actions.addClientAction.mockImplementation(refusingAction());
    show(acme);
    const field = screen.getByLabelText<HTMLInputElement>("New client name");
    fireEvent.change(field, { target: { value: "Globex Ltd" } });
    await press(button("Add"));
    await says("Couldn't add Globex Ltd");
    expect(field.value).toBe("Globex Ltd");
  });

  it("a refused add leaves what was typed while it was on its way", async () => {
    const refuse = refusingAction();
    let answer!: () => void;
    actions.addClientAction.mockImplementation(() => new Promise<void>((resolve) => (answer = resolve)).then(refuse));
    show(acme);
    const field = screen.getByLabelText<HTMLInputElement>("New client name");
    fireEvent.change(field, { target: { value: "Globex" } });
    await press(button("Add"));
    fireEvent.change(field, { target: { value: "Globex Ltd" } });
    await act(async () => answer());
    await says("Couldn't add Globex");
    expect(field.value).toBe("Globex Ltd");
  });

  it("renaming keeps the form open with the typed name", async () => {
    actions.renameClientAction.mockImplementation(refusingAction());
    show(acme);
    await press(button("Rename Acme"));
    fireEvent.change(screen.getByLabelText("Client name"), { target: { value: "Acme Ltd" } });
    await press(button("Save name"));
    await says("Couldn't rename Acme");
    expect(screen.getByLabelText<HTMLInputElement>("Client name").value).toBe("Acme Ltd");
  });

  it("archiving says so", async () => {
    actions.archiveClientAction.mockImplementation(refusingAction());
    show(acme);
    await fromMenu("Archive");
    await says("Couldn't archive Acme");
  });

  it("restoring says so", async () => {
    actions.restoreClientAction.mockImplementation(refusingAction());
    show(archived);
    await fromMenu("Restore");
    await says("Couldn't restore Acme");
  });

  it.each([
    ["Restore both", "undoArchiveClientAction", "Couldn't restore Acme and its projects"],
    ["Restore client only", "restoreClientAction", "Couldn't restore Acme"],
  ] as const)("%s says so in the question", async (answer, action, text) => {
    actions[action].mockImplementation(refusingAction());
    show(withProjects);
    await fromMenu("Restore");
    await press(inDialog().getByRole("button", { name: answer }));
    await says(text);
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("deleting says so in the question, not on an error page", async () => {
    actions.deleteClientAction.mockImplementation(refusingAction());
    show(archived);
    await fromMenu("Delete");
    await press(inDialog().getByRole("button", { name: "Delete client" }));
    await says("Couldn't delete Acme");
  });

  it("an Undo did not run, so a later answer is not put down to it", async () => {
    actions.archiveClientAction.mockResolvedValue({ ok: true, projects: 0, stamp: "s1" });
    actions.undoArchiveClientAction.mockImplementationOnce(refusingAction()).mockResolvedValue({ ok: false, error: "invalid", message: "Acme has changed." });
    show(acme);
    await fromMenu("Archive");
    await press(button("Undo"));
    await says("Couldn't undo archiving Acme");
    await press(button("Undo"));
    await waitFor(() => expect(document.body.textContent).toContain("Acme has changed."));
    expect(document.body.textContent).not.toContain("may have gone through");
  });
});
