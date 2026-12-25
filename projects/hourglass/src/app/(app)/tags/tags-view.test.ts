// @vitest-environment jsdom
// CLK-397: every save on the Tags page that is refused over the page's workspace says so, keeps what was typed and
// reloads nothing.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refusingAction, removeShell, WHY } from "../../../../tests/unit/helpers/refused-save";
import { TagsView } from "./tags-view";

const actions = vi.hoisted(() => ({ addTagAction: vi.fn(), archiveTagAction: vi.fn(), renameTagAction: vi.fn(), restoreTagAction: vi.fn() }));
vi.mock("./actions", () => actions);
const router = vi.hoisted(() => ({ refresh: vi.fn(), replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => router,
  usePathname: () => "/tags",
  useSearchParams: () => new URLSearchParams(),
}));

beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  removeShell();
});

const show = (archived = false) =>
  render(createElement(TagsView, { tags: [{ id: "t1", name: "Acme", archived }], list: { page: 1, pageCount: 1, pageSize: 50, count: 1 }, status: "all", search: "", canManage: true }));

async function press(element: HTMLElement) {
  await act(async () => {
    element.focus();
    fireEvent.click(element);
  });
}

const button = (name: string) => screen.getByRole("button", { name });
const says = (text: string) => waitFor(() => expect(document.body.textContent).toContain(`${text}, ${WHY}`));

describe("a refused save on Tags", () => {
  afterEach(() => expect(router.refresh).not.toHaveBeenCalled());

  it("adding keeps the typed name", async () => {
    actions.addTagAction.mockImplementation(refusingAction());
    show();
    const field = screen.getByLabelText<HTMLInputElement>("New tag name");
    fireEvent.change(field, { target: { value: "Meetings" } });
    await press(button("Add"));
    await says("Couldn't add Meetings");
    expect(field.value).toBe("Meetings");
  });

  it("renaming keeps the form open with the typed name", async () => {
    actions.renameTagAction.mockImplementation(refusingAction());
    show();
    await press(button("Rename Acme"));
    fireEvent.change(screen.getByLabelText("Tag name"), { target: { value: "Acme Ltd" } });
    await press(button("Save name"));
    await says("Couldn't rename Acme");
    expect(screen.getByLabelText<HTMLInputElement>("Tag name").value).toBe("Acme Ltd");
  });

  it.each([
    ["Archive", "archiveTagAction", false, "Couldn't archive Acme"],
    ["Restore", "restoreTagAction", true, "Couldn't restore Acme"],
  ] as const)("%s says so on the row", async (item, action, archived, text) => {
    actions[action].mockImplementation(refusingAction());
    show(archived);
    await press(button("More actions for Acme"));
    await press(await screen.findByRole("menuitem", { name: item }));
    await says(text);
  });
});
