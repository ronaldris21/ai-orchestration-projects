// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { createElement, type ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_PREFERENCES } from "@/lib/format/preferences";
import { FormatProvider } from "@/lib/format/provider";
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

beforeEach(() => {
  for (const action of Object.values(actions)) action.mockReset();
  actions.inviteMember.mockResolvedValue({ ok: "Invite created. Share the link below.", inviteToken: "token-one" });
});
afterEach(cleanup);

const person = (over: Partial<MemberRow>): MemberRow => ({
  userId: "u-olga",
  name: "Olga Owner",
  initials: "OO",
  email: "olga@example.test",
  role: "owner",
  isYou: false,
  canChangeRole: false,
  canRemove: false,
  why: null,
  sentInvites: 0,
  ...over,
});

type Props = ComponentProps<typeof TeamView>;

const view = (over: Partial<Props>) =>
  createElement(
    FormatProvider,
    { prefs: { ...DEFAULT_PREFERENCES, timeZone: "UTC" } },
    createElement(TeamView, { tab: "members", members: [person({ isYou: true })], invites: [], workspaceName: "Olga Agency", manage: true, note: null, ...over }),
  );

const show = (over: Partial<Props> = {}) => render(view(over));

const openInvite = () => {
  fireEvent.click(screen.getByRole("button", { name: "Invite" }));
  return within(screen.getByRole("dialog", { name: "Invite a member" }));
};

const role = (dialog: ReturnType<typeof openInvite>) => dialog.getByLabelText<HTMLSelectElement>("Role");

/** Writes an invite in the open dialog and waits for its link. */
async function createInvite(dialog: ReturnType<typeof openInvite>, email: string, as: "member" | "admin") {
  fireEvent.change(dialog.getByLabelText("Add new member"), { target: { value: email } });
  fireEvent.change(role(dialog), { target: { value: as } });
  fireEvent.click(dialog.getByRole("button", { name: "Create invite" }));
  return dialog.findByTestId("invite-link");
}

describe("inviting", () => {
  it("sends what was written and shows the link", async () => {
    show();
    const link = await createInvite(openInvite(), "new@example.test", "admin");
    expect(link.textContent).toBe(`${window.location.origin}/invite/token-one`);
    const form = actions.inviteMember.mock.calls[0]![1] as FormData;
    expect([form.get("email"), form.get("role")]).toEqual(["new@example.test", "admin"]);
  });

  it("starts the next invite as Member, after an admin was invited (B01)", async () => {
    show();
    const dialog = openInvite();
    await createInvite(dialog, "boss@example.test", "admin");
    fireEvent.click(dialog.getByRole("button", { name: "Invite another" }));
    expect(role(dialog).value).toBe("member");
    expect(dialog.getByLabelText<HTMLInputElement>("Add new member").value).toBe("");
  });

  it("keeps what was typed when the invite is refused", async () => {
    actions.inviteMember.mockResolvedValue({ error: "That person is already a member of this workspace." });
    show();
    const dialog = openInvite();
    fireEvent.change(dialog.getByLabelText("Add new member"), { target: { value: "olga@example.test" } });
    fireEvent.change(role(dialog), { target: { value: "admin" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create invite" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("already a member");
    expect(dialog.getByLabelText<HTMLInputElement>("Add new member").value).toBe("olga@example.test");
    expect(role(dialog).value).toBe("admin");
  });

  it("says it cannot tell whether an invite was made when no answer came", async () => {
    actions.inviteMember.mockRejectedValue(new TypeError("Failed to fetch"));
    show();
    const dialog = openInvite();
    fireEvent.change(dialog.getByLabelText("Add new member"), { target: { value: "new@example.test" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create invite" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("Couldn't confirm that the invite was created: no answer from the server.");
    expect(dialog.getByLabelText<HTMLInputElement>("Add new member").value).toBe("new@example.test");
  });
});

describe("an invite on its way", () => {
  it("cannot be closed, so its link is not lost", async () => {
    let answer!: (result: { ok: string; inviteToken: string }) => void;
    actions.inviteMember.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    show();
    const dialog = openInvite();
    fireEvent.change(dialog.getByLabelText("Add new member"), { target: { value: "new@example.test" } });
    fireEvent.click(dialog.getByRole("button", { name: "Create invite" }));
    await waitFor(() => expect(actions.inviteMember).toHaveBeenCalled());

    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Invite a member" })).not.toBeNull();

    answer({ ok: "Invite created. Share the link below.", inviteToken: "token-one" });
    expect((await dialog.findByTestId("invite-link")).textContent).toContain("/invite/token-one");
  });
});

describe("the link of a new invite", () => {
  it("is gone once the dialog closes, so a revoked invite leaves no dead link (B10)", async () => {
    show();
    const first = openInvite();
    await createInvite(first, "new@example.test", "member");
    fireEvent.click(first.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(screen.queryByTestId("invite-link")).toBeNull();

    const again = openInvite();
    expect(again.queryByTestId("invite-link")).toBeNull();
    expect(again.getByLabelText<HTMLInputElement>("Add new member").value).toBe("");
  });

  it("hands focus back to the Invite button when the dialog closes", async () => {
    show();
    const dialog = openInvite();
    await createInvite(dialog, "new@example.test", "member");
    fireEvent.click(dialog.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: "Invite" })));
  });
});

const invite = (over: Partial<InviteRow> = {}): InviteRow => ({
  id: "invite-one",
  email: "new@example.test",
  role: "member",
  token: "token-one",
  expiresAt: "2030-03-14T12:00:00.000Z",
  valid: true,
  senderName: "Olga Owner",
  ...over,
});

describe("a change the server refuses", () => {
  it("says so in the revoke question and reports no success", async () => {
    actions.revokeInviteAction.mockResolvedValue({ error: "Only owners and admins can revoke invites." });
    show({ tab: "invites", invites: [invite()] });
    fireEvent.click(screen.getByRole("button", { name: "Revoke the invite for new@example.test" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Revoke invite" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("Only owners and admins can revoke invites.");
    expect(screen.queryByTestId("entry-toast")).toBeNull();
    expect((actions.revokeInviteAction.mock.calls[0]![1] as FormData).get("inviteId")).toBe("invite-one");
  });

  it("says so on the row whose invite could not be kept", async () => {
    actions.keepInviteAction.mockResolvedValue({ error: "Invite not found." });
    show({ tab: "invites", invites: [invite({ valid: false, senderName: null })] });
    const row = within(screen.getByTestId("invite-row"));
    expect(row.getByText("Not valid. We don’t know who sent it.")).toBeTruthy();
    fireEvent.click(row.getByRole("button", { name: "Keep invite" }));
    expect((await row.findByRole("alert")).textContent).toBe("Invite not found.");
  });

  it("says it cannot tell whether a role changed when no answer came", async () => {
    actions.changeMemberRole.mockRejectedValue(new TypeError("Failed to fetch"));
    show({ members: [person({ userId: "u-sam", name: "Sam Member", role: "member", canChangeRole: true })] });
    fireEvent.click(screen.getByRole("button", { name: "Role for Sam Member: Member" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /^Admin/ }));
    const dialog = within(await screen.findByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Make admin" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("Couldn't confirm that the role of Sam Member was changed: no answer from the server.");
  });
});

describe("a revoke after the person joined", () => {
  it("stays in the question with no toast, and then focus is on the Pending invites heading", async () => {
    const other = invite({ id: "invite-two", email: "other@example.test", token: "token-two" });
    const page = show({ tab: "invites", invites: [invite(), other] });
    actions.revokeInviteAction.mockImplementation(async () => {
      page.rerender(view({ tab: "invites", invites: [other] }));
      return { error: "new@example.test has already joined this workspace.", joined: true };
    });
    fireEvent.click(screen.getByRole("button", { name: "Revoke the invite for new@example.test" }));
    const dialog = within(screen.getByRole("dialog"));
    fireEvent.click(dialog.getByRole("button", { name: "Revoke invite" }));
    expect((await dialog.findByRole("alert")).textContent).toContain("has already joined this workspace.");
    expect(screen.queryByTestId("entry-toast")).toBeNull();

    // There is nothing left to revoke, so the question stops offering it, and focus is not left behind (CLK-385).
    const cancel = dialog.getByRole<HTMLButtonElement>("button", { name: "Cancel" });
    await waitFor(() => expect(cancel.disabled).toBe(false));
    expect(dialog.queryByRole("button", { name: "Revoke invite" })).toBeNull();
    expect(screen.getByRole("dialog").textContent).not.toContain("invite this address again");
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Pending invites" })));
  });
});

describe("focus after a change takes its control away", () => {
  const me = person({ userId: "u-me", name: "Ada Admin", role: "admin", isYou: true, canChangeRole: true });

  it("goes to the Members heading after you step down (B12)", async () => {
    const page = show({ members: [me] });
    // What the server's answer brings with it: the same page, drawn for someone who is now a member.
    actions.changeMemberRole.mockImplementation(async () => {
      page.rerender(view({ members: [{ ...me, role: "member", canChangeRole: false }], manage: false }));
      return { ok: "Role updated." };
    });
    fireEvent.click(screen.getByRole("button", { name: "Role for Ada Admin: Admin" }));
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /^Member/ }));
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Step down" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Members" })));
  });

  it("goes to the Pending invites heading after the last one is revoked", async () => {
    const page = show({ tab: "invites", invites: [invite()] });
    actions.revokeInviteAction.mockImplementation(async () => {
      page.rerender(view({ tab: "invites", invites: [] }));
      return { ok: "Invite revoked." };
    });
    fireEvent.click(screen.getByRole("button", { name: "Revoke the invite for new@example.test" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Revoke invite" }));
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Pending invites" })));
  });
});

describe("keeping an invite", () => {
  it("is announced, and focus stays in the row (CLK-385)", async () => {
    const page = show({ tab: "invites", invites: [invite({ valid: false })] });
    actions.keepInviteAction.mockImplementation(async () => {
      page.rerender(view({ tab: "invites", invites: [invite()] }));
      return { ok: "Invite kept." };
    });
    fireEvent.click(screen.getByRole("button", { name: "Keep invite" }));
    expect((await screen.findByTestId("entry-toast")).textContent).toContain("Kept the invite for new@example.test.");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Copy link for new@example.test" }));
  });
});

describe("copying a link", () => {
  it("changes the button and tells a screen reader, with no message over the page", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...window.navigator, clipboard: { writeText } });
    show({ tab: "invites", invites: [invite()] });
    fireEvent.click(screen.getByRole("button", { name: "Copy link for new@example.test" }));
    await screen.findByRole("button", { name: "Copied" });
    expect(screen.getByText("Link copied").getAttribute("role")).toBe("status");
    expect(screen.queryByTestId("entry-toast")).toBeNull();
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/invite/token-one`);
    vi.unstubAllGlobals();
  });
});
