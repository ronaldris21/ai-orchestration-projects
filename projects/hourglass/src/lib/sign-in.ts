// The parts of signing in that a product switches on or off (src/config/sign-in.ts). Pure: `pnpm pipeline status` and the
// pages read it too.

export type SignInPart = "password" | "google" | "emailLink" | "confirmEmail";

/** The settings each part needs in the environment. */
export const PART_SETTINGS: Record<SignInPart, readonly string[]> = {
  password: [],
  google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"],
  emailLink: ["EMAIL_TRANSPORT"],
  confirmEmail: ["EMAIL_TRANSPORT"],
};

/** What `/api/health` says about a part. Anybody can read it, so it names no setting. */
export type PartHealth = "on" | "off" | "not configured";

/** What a person reads when an action needs a method that is off. */
export const METHOD_OFF = "This way to sign in is not available here.";
