import "server-only";
// Which ways to sign in work in this process: what the product offers (src/config/sign-in.ts), less what has no settings
// here. Everything that signs in, or changes how somebody does, asks `signIn()` first.
import { SIGN_IN, type SignInConfig } from "@/config/sign-in";
import { PART_SETTINGS, type PartHealth, type SignInPart } from "@/lib/sign-in";
import { mailer } from "./mailer";

export type PartState = { on: true } | { on: false; why: "product" } | { on: false; why: "not-configured"; missing: readonly string[] };
export type SignInState = Record<SignInPart, PartState>;
type Env = Readonly<Record<string, string | undefined>>;

const METHODS = ["password", "google", "emailLink"] as const;

function partState(wanted: boolean, missing: readonly string[]): PartState {
  if (!wanted) return { on: false, why: "product" };
  return missing.length === 0 ? { on: true } : { on: false, why: "not-configured", missing };
}

/** Throws an Error that names settings, never values. Empty counts as unset. */
export function resolveSignIn(c: SignInConfig, env: Env, email: "off" | "mailbox" | "http"): SignInState {
  const google = PART_SETTINGS.google.filter((name) => (env[name]?.trim() ?? "") === "");
  if (c.methods.google && google.length > 0 && google.length < PART_SETTINGS.google.length) {
    throw new Error(`Google sign-in has only some of its settings. Missing: ${google.join(", ")}.`);
  }
  const sending = email === "off" ? PART_SETTINGS.emailLink : [];
  const state: SignInState = {
    password: partState(c.methods.password, []),
    google: partState(c.methods.google, google),
    emailLink: partState(c.methods.emailLink, sending),
    confirmEmail: partState(c.confirmEmail, sending),
  };
  if (!METHODS.some((method) => state[method].on)) {
    const missing = METHODS.flatMap((method) => missingOf(state[method]));
    throw new Error(`Nobody could sign in. ${missing.length > 0 ? `Missing settings: ${missing.join(", ")}` : "No method is on in src/config/sign-in.ts"}.`);
  }
  return state;
}

/** The settings a part lacks here, if that is why it is off. */
export const missingOf = (state: PartState): readonly string[] => (!state.on && state.why === "not-configured" ? state.missing : []);

let resolved: SignInState | undefined;
/** This process's answer, worked out once. `src/instrumentation.ts` asks at boot and stops the server when it throws. */
export function signIn(): SignInState {
  resolved ??= resolveSignIn(SIGN_IN, process.env, mailer().transport);
  return resolved;
}

const health = (state: PartState): PartHealth => {
  if (state.on) return "on";
  return state.why === "product" ? "off" : "not configured";
};

/** For `/api/health`, which anybody can read: no setting is named. Those are in the boot log and in `pnpm pipeline status`. */
export function signInHealth(): Record<SignInPart, PartHealth> {
  const { password, google, emailLink, confirmEmail } = signIn();
  return { password: health(password), google: health(google), emailLink: health(emailLink), confirmEmail: health(confirmEmail) };
}

const NAMES = { password: "Password sign-in", google: "Google sign-in", emailLink: "Sign-in by email link" };
/** An allow-list, so an unset or unknown environment counts as production: people there can do nothing with the line. */
const TELL_ENVS = ["development", "testing", "e2e", "preview"];

/** What the login and sign-up pages say about a method of this product that has no settings here. */
export function notSetUpHere(appEnv = process.env.APP_ENV): string[] {
  if (!TELL_ENVS.includes(appEnv ?? "")) return [];
  const state = signIn();
  return METHODS.filter((method) => missingOf(state[method]).length > 0).map((method) => `${NAMES[method]} is not set up in this environment.`);
}
