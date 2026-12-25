// The two actions on a pending invite, without a database: what they answer, and when they redraw the page.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { keepInviteAction, revokeInviteAction } from "@/app/(app)/actions";

const team = vi.hoisted(() => ({ revokeWorkspaceInvite: vi.fn(), keepWorkspaceInvite: vi.fn() }));
const cache = vi.hoisted(() => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/team", () => team);
vi.mock("next/cache", () => cache);
vi.mock("@/server/context", () => ({ getContext: async () => ({}) }));
vi.mock("@/server/account", () => ({}));
vi.mock("@/server/auth", () => ({}));
vi.mock("@/server/sessions", () => ({}));

const form = () => {
  const data = new FormData();
  data.set("inviteId", "invite-one");
  return data;
};

beforeEach(() => {
  cache.revalidatePath.mockReset();
  team.revokeWorkspaceInvite.mockReset();
  team.keepWorkspaceInvite.mockReset();
});

describe.each([
  ["revokeInviteAction", revokeInviteAction, team.revokeWorkspaceInvite, "Only owners and admins can revoke invites."],
  ["keepInviteAction", keepInviteAction, team.keepWorkspaceInvite, "Invite not found."],
] as const)("%s", (_name, action, rule, refusal) => {
  it("answers with the refusal and leaves the page as it is (B09)", async () => {
    rule.mockResolvedValue({ ok: false, error: refusal });
    expect(await action(undefined, form())).toEqual({ error: refusal });
    expect(cache.revalidatePath).not.toHaveBeenCalled();
  });

  it("redraws the team once it is done", async () => {
    rule.mockResolvedValue({ ok: true, value: undefined });
    expect((await action(undefined, form()))?.error).toBeUndefined();
    expect(rule).toHaveBeenCalledWith({}, "invite-one");
    expect(cache.revalidatePath).toHaveBeenCalledWith("/team");
  });
});

// CLK-417: the one refusal that redraws, because the row on the page is out of date.
it("revokeInviteAction redraws the team when the person has joined, and says so", async () => {
  team.revokeWorkspaceInvite.mockResolvedValue({ ok: false, joined: true, error: "new@example.test has already joined this workspace." });
  expect(await revokeInviteAction(undefined, form())).toEqual({ error: "new@example.test has already joined this workspace.", joined: true });
  expect(cache.revalidatePath).toHaveBeenCalledWith("/team");
});
