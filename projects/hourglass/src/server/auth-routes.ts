import "server-only";
// The second lock on a method that is off. `emailAndPassword.enabled: false` closes better-auth's sign-in and sign-up, but
// not its routes that check, change, set or reset a password, nor our own endpoints. So every route says here what it
// needs, and one that needs something that is off, or is not in the list, is refused before better-auth reads its input.
import type { BetterAuthPlugin } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { SignInPart } from "@/lib/sign-in";
import { signIn } from "./sign-in-methods";

/** By path, or by name for an endpoint without one. `any`: it needs no method. tests/unit/auth-routes.test.ts compares it with better-auth. */
export const ROUTE_NEEDS: Readonly<Record<string, SignInPart | "any">> = {
  "/sign-in/email": "password",
  "/sign-up/email": "password",
  "/request-password-reset": "password",
  "/reset-password": "password",
  "/reset-password/:token": "password",
  "/verify-password": "password",
  "/change-password": "password",
  setPassword: "password",
  replacePassword: "password",
  checkPassword: "password",
  replaceForgottenPassword: "password",
  "/sign-in/social": "google",
  "/callback/:id": "google",
  "/link-social": "google",
  "/refresh-token": "google",
  "/get-access-token": "google",
  "/account-info": "google",
  "/send-verification-email": "confirmEmail",
  "/verify-email": "confirmEmail",
  "/get-session": "any",
  "/list-sessions": "any",
  "/update-session": "any",
  "/revoke-session": "any",
  "/revoke-sessions": "any",
  "/revoke-other-sessions": "any",
  "/sign-out": "any",
  "/list-accounts": "any",
  "/unlink-account": "any",
  "/update-user": "any",
  "/change-email": "any",
  "/delete-user": "any",
  "/delete-user/callback": "any",
  "/ok": "any",
  "/error": "any",
};

export const METHOD_OFF_CODE = "SIGN_IN_METHOD_OFF";

function refused(route: unknown): boolean {
  const needs = typeof route === "string" && Object.hasOwn(ROUTE_NEEDS, route) ? ROUTE_NEEDS[route] : undefined;
  return needs === undefined || (needs !== "any" && !signIn()[needs].on);
}

/** Runs before every better-auth endpoint, called through `api` or over HTTP. */
export const signInMethodGuard = () =>
  ({
    id: "sign-in-methods",
    hooks: {
      before: [
        {
          // better-auth hands over the endpoint's name as `operationId`, which its type leaves out.
          matcher: (ctx) => refused(ctx.path ?? (ctx as { operationId?: unknown }).operationId),
          handler: createAuthMiddleware(async () => {
            throw new APIError("FORBIDDEN", { code: METHOD_OFF_CODE });
          }),
        },
      ],
    },
  }) satisfies BetterAuthPlugin;
