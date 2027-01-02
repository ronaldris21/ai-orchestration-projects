import "server-only";
// The words of the messages about an account. No name and nothing that anybody typed: a stranger can cause them to be
// sent. The layout of `@/server/email` adds the product's name.
import type { EmailContent } from "@/server/email";
import { LINK_TTL_MS } from "./links";

export function resetPasswordEmail(url: string): EmailContent {
  const minutes = LINK_TTL_MS["reset-password"] / 60_000;
  return {
    subject: "Reset your password",
    paragraphs: ["Someone asked to reset the password of the account with this email address.", `The link works once, within ${minutes} minutes.`],
    action: { label: "Choose a new password", url },
    footer: "If you did not ask for this, you can ignore this email. Your password stays the same.",
  };
}

export function passwordChangedEmail(): EmailContent {
  return {
    subject: "Your password was changed",
    paragraphs: ["The password of your account was changed with a link sent to this email address. Your account was logged out on every device."],
    footer: "If this was not you, someone else may be able to read your email. Change the password of your mailbox first, then reset this one from the login page.",
  };
}
