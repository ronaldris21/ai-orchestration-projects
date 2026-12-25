// The workspace the page on screen shows, and why an action was refused over it (CLK-373 plan, CLK-377). A refusal
// is told by the digest of what the server threw, which is all of a server error that a production build hands the
// browser. The forms come first: the shell's `data-workspace` attributes and the server's refusal come with CLK-379.

/** The request header that names the workspace of the page a write comes from. */
export const ACTION_HEADER = "x-action-workspace";

/** The page shows another workspace than the session's. */
export const WORKSPACE_CHANGED = "WORKSPACE_CHANGED";
/** The action did not say which workspace its page shows. */
export const WORKSPACE_MISSING = "WORKSPACE_MISSING";

export const WORKSPACE_FAILURES = ["other-workspace", "moving-workspace", "no-workspace"] as const;
export type WorkspaceFailure = (typeof WORKSPACE_FAILURES)[number];

/** Null outside the shell. */
export function shownWorkspace(): { id: string; name: string } | null {
  const { workspace: id, workspaceName: name } = document.querySelector<HTMLElement>("[data-workspace]")?.dataset ?? {};
  return id && name ? { id, name } : null;
}

/** `before`: `shownWorkspace()` when the person pressed. Null when the error is not one of the two digests. */
export function workspaceFailure(error: unknown, before: { id: string } | null): WorkspaceFailure | null {
  const digest = typeof error === "object" && error !== null && "digest" in error ? error.digest : undefined;
  if (digest === WORKSPACE_MISSING) return "no-workspace";
  if (digest !== WORKSPACE_CHANGED) return null;
  const now = shownWorkspace();
  return before && now && now.id !== before.id ? "moving-workspace" : "other-workspace";
}
