// A save refused over the workspace of the page (CLK-373), as a component test sees it: the page shows Acme, and the
// action rejects with the digest after the shell has changed, so only a caller that noted Acme at the press can tell.
import { WORKSPACE_CHANGED } from "../../../src/lib/shown-workspace";

export const WHY = "nothing was saved: your change of workspace was not confirmed yet. Check the workspace name and try again. If this comes back, reload the page.";

/** Draws the shell's attributes. Returns the refusing action. */
export function refusingAction() {
  const shell = document.querySelector<HTMLElement>("[data-workspace]") ?? document.documentElement.appendChild(document.createElement("div"));
  Object.assign(shell.dataset, { workspace: "w1", workspaceName: "Acme" });
  return async () => {
    Object.assign(shell.dataset, { workspace: "w2", workspaceName: "Globex" });
    throw Object.assign(new Error("Refused."), { digest: WORKSPACE_CHANGED });
  };
}

export const removeShell = () => document.querySelector("[data-workspace]")?.remove();
