// @vitest-environment jsdom
// CLK-445: the question before a workspace is deleted, and what each answer does to what was typed.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format";
import { FormatProvider } from "@/lib/format/provider";
import { deleteWorkspaceAction } from "./workspace-actions";
import { DeleteWorkspace } from "./delete-workspace";

vi.mock("./workspace-actions", () => ({ deleteWorkspaceAction: vi.fn() }));
const sent = vi.mocked(deleteWorkspaceAction);

type Contents = { members: number; entries: number; projects: number; clients: number };
const assign = vi.fn();

function show({ name = "Acme", timeZone = "UTC", ...contents }: Partial<Contents> & { name?: string; timeZone?: string } = {}) {
  const { members, entries, projects, clients } = { members: 5, entries: 1200, projects: 8, clients: 3, ...contents };
  const held = [
    { count: entries, one: "time entry", many: "time entries" },
    { count: projects, one: "project", many: "projects" },
    { count: clients, one: "client", many: "clients" },
  ];
  const props = { workspaceId: "w1", name, graceDays: 14, contents: { members, held } };
  render(createElement(FormatProvider, { prefs: { ...DEFAULT_PREFERENCES, timeZone } }, createElement(DeleteWorkspace, { ...props, leave: assign })));
}

const opener = () => screen.getAllByRole("button", { name: "Delete workspace", hidden: true })[0]!;
const dialog = () => screen.getByRole("dialog");
const field = () => screen.getByLabelText<HTMLInputElement>("Type the workspace's name to confirm");
const confirm = () => [...dialog().querySelectorAll("button")].find((b) => b.textContent === "Delete workspace")!;
const open = () => act(async () => (opener().focus(), fireEvent.click(opener())));
const type = (text: string) => fireEvent.change(field(), { target: { value: text } });
const press = (button: HTMLElement) => act(async () => fireEvent.click(button));

beforeEach(() => {
  sent.mockReset().mockResolvedValue({ ok: true });
  assign.mockReset();
  document.body.innerHTML = '<div data-workspace="w1" data-workspace-name="Acme"></div>';
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("the question", () => {
  it("says how many people lose access, what goes and the day it goes for good", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2027-01-01T10:00:00Z") });
    show();
    await open();
    expect(screen.getByRole("dialog", { name: "Delete Acme?" })).toBeTruthy();
    expect(dialog().textContent).toContain(
      "5 people lose access now. 1,200 time entries, 8 projects and 3 clients are removed for good on Jan 15, 2027. Until then you can restore the workspace from your profile.",
    );
  });

  it("counts one, none and more than 100,000", async () => {
    show({ members: 1, entries: 0, projects: 1, clients: 1 });
    await open();
    expect(dialog().textContent).toContain("1 person loses access now. 0 time entries, 1 project and 1 client are removed");
    cleanup();
    show({ entries: 120_000, clients: 1200 });
    await open();
    expect(dialog().textContent).toContain("120,000 time entries, 8 projects and 1,200 clients are removed");
  });

  it("names the day in the person's time zone, with its year, as of the moment it is asked", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-10T10:00:00Z") });
    show({ timeZone: "Pacific/Auckland" });
    // The page stays open for ten days.
    vi.setSystemTime(new Date("2026-12-20T12:00:00Z"));
    await open();
    expect(dialog().textContent).toContain("for good on Jan 4, 2027.");
  });
});

describe("typing the name", () => {
  it("is what lets it go ahead: exact, in the same case, with spaces around it allowed", async () => {
    show();
    await open();
    // The dialog moves the focus a frame after it opens.
    await waitFor(() => expect(document.activeElement).toBe(field()));
    for (const text of ["", "acme", "Acm", "Acme."]) {
      type(text);
      expect(confirm().disabled).toBe(true);
      await act(async () => fireEvent.submit(field().form!));
    }
    expect(sent).not.toHaveBeenCalled();
    type(" Acme ");
    expect(confirm().disabled).toBe(false);
  });

  it("sends the page's workspace and what was typed, then leaves the page", async () => {
    show();
    await open();
    type("Acme");
    await act(async () => fireEvent.submit(field().form!));
    expect(sent.mock.calls).toEqual([[{ workspaceId: "w1", name: "Acme" }]]);
    expect(assign.mock.calls).toEqual([["/tracker"]]);
  });
});

describe("while it is on its way", () => {
  it("sends once, shows that it waits, and can't be cancelled", async () => {
    let answer!: (value: { ok: true }) => void;
    sent.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show();
    await open();
    type("Acme");
    await press(confirm());
    await press(confirm());
    await act(async () => fireEvent.submit(field().form!));
    expect(sent).toHaveBeenCalledOnce();
    expect(confirm().getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole<HTMLButtonElement>("button", { name: "Cancel" }).disabled).toBe(true);
    await act(async () => fireEvent.keyDown(field(), { key: "Escape" }));
    expect(dialog()).toBeTruthy();
    expect(assign).not.toHaveBeenCalled();
    await act(async () => answer({ ok: true }));
    expect(assign).toHaveBeenCalledOnce();
  });
});

describe("a refusal", () => {
  it.each(["Only the owner can delete a workspace.", "That is not the workspace's name."])("is shown in the dialog, and what was typed stays: %s", async (error) => {
    sent.mockResolvedValue({ ok: false, code: "forbidden", error });
    show();
    await open();
    type("Acme");
    await press(confirm());
    expect(screen.getByRole("alert").textContent).toBe(error);
    expect(field().value).toBe("Acme");
    expect(assign).not.toHaveBeenCalled();
  });

  it("is never claimed when the answer was lost", async () => {
    sent.mockRejectedValue(new TypeError("Failed to fetch"));
    show();
    await open();
    type("Acme");
    await press(confirm());
    expect(screen.getByRole("alert").textContent).toBe("Couldn't confirm that the workspace was deleted: no answer from the server. Check your connection and try again.");
    expect(assign).not.toHaveBeenCalled();
  });
});

describe("closing it", () => {
  it.each(["Cancel", "Escape"])("with %s sends nothing and forgets what was typed", async (how) => {
    show();
    await open();
    type("Acme");
    await act(async () => (how === "Cancel" ? fireEvent.click(screen.getByRole("button", { name: "Cancel" })) : fireEvent.keyDown(field(), { key: "Escape" })));
    expect(sent).not.toHaveBeenCalled();
    await open();
    expect(field().value).toBe("");
  });
});
