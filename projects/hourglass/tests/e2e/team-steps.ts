// The Team page's invite dialog, as the specs drive it.
import { expect, type Page } from "@playwright/test";
import { submitted } from "./helpers";

export const inviteButton = (page: Page) => page.getByRole("button", { name: "Invite", exact: true });
export const inviteDialog = (page: Page) => page.getByRole("dialog", { name: "Invite a member" });

/** From the Team page: makes an invite and leaves the dialog open on its link, which is returned. */
export async function createInvite(page: Page, email: string, role: "member" | "admin" = "member"): Promise<string> {
  await inviteButton(page).click();
  const dialog = inviteDialog(page);
  await dialog.getByLabel("Add new member").fill(email);
  await dialog.getByLabel("Role", { exact: true }).selectOption(role);
  await submitted(page, () => dialog.getByRole("button", { name: "Create invite" }).click());
  return (await dialog.getByTestId("invite-link").innerText()).trim();
}

export async function closeInvite(page: Page) {
  await inviteDialog(page).getByRole("button", { name: "Close" }).click();
  await expect(inviteDialog(page)).toHaveCount(0);
}

/** `createInvite`, then the dialog is closed again. */
export async function invitePerson(page: Page, email: string, role: "member" | "admin" = "member"): Promise<string> {
  const link = await createInvite(page, email, role);
  await closeInvite(page);
  return link;
}

export const tab = (page: Page, name: "Members" | "Pending invites") => page.getByRole("navigation", { name: "Team lists" }).getByRole("link", { name: new RegExp(`^${name} \\d+$`) });
