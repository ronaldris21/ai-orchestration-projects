// @vitest-environment jsdom
import { afterEach, describe, expect, it } from "vitest";
import { shownWorkspace, WORKSPACE_CHANGED, WORKSPACE_MISSING, workspaceFailure } from "./shown-workspace";

const show = (id: string, name: string) => (document.body.innerHTML = `<div data-workspace="${id}" data-workspace-name="${name}"></div>`);
const refused = (digest: string) => Object.assign(new Error("hidden"), { digest });
afterEach(() => (document.body.innerHTML = ""));

describe("shownWorkspace", () => {
  it("reads the workspace of the page on screen", () => {
    show("w1", "Acme");
    expect(shownWorkspace()).toEqual({ id: "w1", name: "Acme" });
  });

  it("is null outside the shell", () => expect(shownWorkspace()).toBeNull());
});

describe("workspaceFailure", () => {
  it("is null for any other error", () => {
    for (const error of [new Error("x"), new TypeError("Failed to fetch"), refused("123"), null, "WORKSPACE_CHANGED"]) {
      expect(workspaceFailure(error, null)).toBeNull();
    }
  });

  it("knows an action that did not say its workspace", () => {
    expect(workspaceFailure(refused(WORKSPACE_MISSING), { id: "w1" })).toBe("no-workspace");
  });

  it("says another workspace when the page still shows what it showed at the press", () => {
    show("w1", "Acme");
    expect(workspaceFailure(refused(WORKSPACE_CHANGED), { id: "w1" })).toBe("other-workspace");
    expect(workspaceFailure(refused(WORKSPACE_CHANGED), null)).toBe("other-workspace");
  });

  it("says the change was not confirmed when the page shows another workspace than at the press", () => {
    show("w2", "Beta");
    expect(workspaceFailure(refused(WORKSPACE_CHANGED), { id: "w1" })).toBe("moving-workspace");
  });
});
