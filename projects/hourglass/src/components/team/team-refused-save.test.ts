// @vitest-environment jsdom
// CLK-397: every save on the Team page that is refused over the page's workspace says so, keeps what was typed and
// reloads nothing.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import { FormatProvider } from "@/lib/format/provider";
import { refusingAction, removeShell, WHY } from "../../../tests/unit/helpers/refused-save";
import { TeamView } from "./team-view";
import type { InviteRow, MemberRow } from "./types";

const actions = vi.hoisted(() => ({
  inviteMember: vi.fn(),
  changeMemberRole: vi.fn(),
  removeMemberAction: vi.fn(),
  revokeInviteAction: vi.fn(),
  keepInviteAction: vi.fn(),
}));
vi.mock("@/app/(app)/actions", () => actions);
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", async (original) => ({ ...(await original<typeof import("next/navigation")>()), useRouter: () => router }));

beforeEach(() => vi.resetAllMocks());
afterEach(() => {
  cleanup();
  removeShell();
});

const max: MemberRow = { userId: "u-max", name: "Max", initials: "M", email: "max@example.test", role: "member", isYou: false, canChangeRole: true, canRemove: true, why: null, sentInvites: 0 };
const invite: InviteRow = { id: "i1", email: "new@example.test", role: "member", token: "token-one", expiresAt: "2030-01-01T00:00:00.000Z", valid: false, senderName: null };

const show = (tab: "members" | "invites" = "members") =>
  render(
    createElement(
      FormatProvider,
      { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } } as never,
      createElement(TeamView, { tab, members: [max], invites: [invite], workspaceName: "Acme", manage: true, note: null }),
    ),
  );

async function press(element: HTMLElement) {
  await act(async () => {
    element.focus();
    fireEvent.click(element);
  });
}

const button = (name: string) => screen.getByRole("button", { name });
const inDialog = () => within(screen.getByRole("dialog"));
const says = (text: string) => waitFor(() => expect(document.body.textContent).toContain(`${text}, ${WHY}`));

describe("a refused save on Team", () => {
  afterEach(() => expect(router.refresh).not.toHaveBeenCalled());

  it("inviting keeps the email and the role", async () => {
    actions.inviteMember.mockImplementation(refusingAction());
    show();
    await press(button("Invite"));
    fireEvent.change(inDialog().getByLabelText("Add new member"), { target: { value: "boss@example.test" } });
    fireEvent.change(inDialog().getByLabelText("Role"), { target: { value: "admin" } });
    await press(inDialog().getByRole("button", { name: "Create invite" }));
    await says("Couldn't create the invite");
    expect(inDialog().getByLabelText<HTMLInputElement>("Add new member").value).toBe("boss@example.test");
    expect(inDialog().getByLabelText<HTMLSelectElement>("Role").value).toBe("admin");
  });

  it("a role change says so in its question", async () => {
    actions.changeMemberRole.mockImplementation(refusingAction());
    show();
    await press(button("Role for Max: Member"));
    await press(await screen.findByRole("menuitemradio", { name: /Admin/ }));
    await press(inDialog().getByRole("button", { name: "Make admin" }));
    await says("Couldn't change the role of Max");
  });

  it("a removal says so in its question", async () => {
    actions.removeMemberAction.mockImplementation(refusingAction());
    show();
    await press(button("Remove Max"));
    await press(inDialog().getByRole("button", { name: "Remove member" }));
    await says("Couldn't remove Max");
  });

  it("a revoke says so in its question", async () => {
    actions.revokeInviteAction.mockImplementation(refusingAction());
    show("invites");
    await press(button("Revoke the invite for new@example.test"));
    await press(inDialog().getByRole("button", { name: "Revoke invite" }));
    await says("Couldn't revoke the invite for new@example.test");
  });

  it("keeping an invite says so under it", async () => {
    actions.keepInviteAction.mockImplementation(refusingAction());
    show("invites");
    await press(button("Keep invite"));
    await says("Couldn't keep the invite for new@example.test");
  });
});
