import { expect, SIGNED_OUT, test } from "./fixtures/account";
import { signUp, uniqueEmail } from "./helpers";
import { invitePerson, tab } from "./team-steps";

test.describe("in Nadia Studio", () => {
  test.use({ workspaceName: "Nadia Studio" });

  test("an owner's admin invite link is accepted once by a second browser and the new member shows up as Admin", async ({ page, browser }) => {
    const inviteeEmail = uniqueEmail("lena");

    await page.goto("/team");
    const link = await invitePerson(page, inviteeEmail, "admin");
    expect(link).toMatch(/\/invite\/[\w-]+$/);
    await tab(page, "Pending invites").click();
    await expect(page.getByTestId("invite-row")).toContainText(inviteeEmail);

    const inviteeContext = await browser.newContext(SIGNED_OUT);
    const invitee = await inviteeContext.newPage();

    // Signed out, the link offers sign-up or log-in and names the role.
    await invitee.goto(link);
    await expect(invitee.getByRole("heading", { name: "Join Nadia Studio" })).toBeVisible();
    await expect(invitee.getByText("invited to join as an admin")).toBeVisible();
    await expect(invitee.getByRole("link", { name: "Create an account to join" })).toBeVisible();
    // The address carries the invite: without it the new account gets a workspace of its own instead.
    await expect(invitee.getByRole("link", { name: "Create an account to join" })).toHaveAttribute("href", `/signup?invite=${link.split("/invite/")[1]}`);
    await expect(invitee.getByRole("link", { name: "I already have an account" })).not.toHaveCSS("border-top-color", "rgba(0, 0, 0, 0)");
    await expect(invitee.getByRole("button", { name: "Accept invite" })).toHaveCount(0);

    await signUp(invitee, { name: "Lena Lead", email: inviteeEmail, workspace: "Lena Solo" });
    await invitee.goto(link);
    await invitee.getByRole("button", { name: "Accept invite" }).click();
    await expect(invitee).toHaveURL(/\/tracker$/);
    await expect(invitee.getByTestId("workspace-name")).toHaveText("Nadia Studio");

    // The owner sees the new member with the invited role, and the invite is no longer pending.
    await page.reload();
    await expect(page.getByText("No pending invites", { exact: true })).toBeVisible();
    await expect(page.getByTestId("invite-row")).toHaveCount(0);
    await tab(page, "Members").click();
    await expect(page.getByTestId("member-row")).toHaveCount(2);
    const row = page.getByTestId("member-row").filter({ hasText: "Lena Lead" });
    await expect(row.getByTestId("role-badge")).toHaveText("Admin");

    // A link works once.
    await invitee.goto(link);
    await expect(invitee.getByRole("heading", { name: "Invite not available" })).toBeVisible();
    await expect(invitee.getByRole("button", { name: "Accept invite" })).toHaveCount(0);

    await inviteeContext.close();
  });

  test("an invite link with a tampered token shows not-found copy and never offers to join", async ({ page, browser }) => {
    await page.goto("/team");
    const link = await invitePerson(page, uniqueEmail("tamper"));
    const token = link.split("/invite/")[1] ?? "";
    expect(token.length).toBeGreaterThan(8);
    const flipped = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");

    // The owner's own session and a stranger get the same answer.
    const signedOut = await browser.newContext(SIGNED_OUT);
    const stranger = await signedOut.newPage();
    for (const [who, tab] of [["owner", page], ["stranger", stranger]] as const) {
      for (const bad of [flipped, `${token}x`, "not-a-real-token"]) {
        await tab.goto(`/invite/${bad}`);
        await expect(tab.getByRole("heading", { name: "Invite not available" }), `${who} with ${bad}`).toBeVisible();
        await expect(tab.getByText("invalid, was already used, or has expired")).toBeVisible();
        await expect(tab.getByRole("button", { name: "Accept invite" })).toHaveCount(0);
        await expect(tab.getByRole("link", { name: "Create an account to join" })).toHaveCount(0);
      }
    }
    await signedOut.close();

    // The real link is still pending: tampering didn't consume it.
    await page.goto("/team?tab=invites");
    await expect(page.getByTestId("invite-row")).toHaveCount(1);
  });
});
