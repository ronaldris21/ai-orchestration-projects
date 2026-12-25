// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, startTransition, Suspense, use, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ErrorBoundaryView } from "./error-boundary-view";

afterEach(cleanup);

const CANARY = "CanaryMessage-4f1c9e";
const DIGEST = "1234567890";
const serverError = () => Object.assign(new Error(CANARY), { digest: DIGEST });

describe("ErrorBoundaryView", () => {
  it.each(["app", "root", "global"] as const)("%s: never renders the error's message or a status code, only the digest", (scope) => {
    const { container } = render(createElement(ErrorBoundaryView, { error: serverError(), retry: () => {}, scope }));
    expect(container.textContent).not.toContain(CANARY);
    expect(container.textContent).not.toMatch(/\b(404|500)\b/);
    expect(screen.getByRole("heading", { level: 1, name: "Something went wrong" })).toBeTruthy();
    expect(screen.getByTestId("error-digest").textContent).toBe(DIGEST);
    expect(container.textContent).toContain(`Reference: ${DIGEST}`);
  });

  it.each(["app", "root", "global"] as const)("%s: a page refused over its workspace says so and offers only Reload", (scope) => {
    const reload = vi.fn();
    vi.stubGlobal("location", { reload });
    const refused = Object.assign(new Error(CANARY), { digest: "WORKSPACE_CHANGED" });
    const { container } = render(createElement(ErrorBoundaryView, { error: refused, retry: () => {}, scope }));
    expect(screen.getByText("You are now in another workspace than this page. Reload to go on.")).toBeTruthy();
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Reload"]);
    expect(screen.queryByRole("link")).toBeNull();
    expect(container.textContent).not.toMatch(/Reference|WORKSPACE|Something went wrong/);
    expect(reload).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Reload" }));
    expect(reload).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("says there is no reference when the browser raised the error", () => {
    const { container } = render(createElement(ErrorBoundaryView, { error: new Error(CANARY), retry: () => {}, scope: "root" }));
    expect(container.textContent).toContain("No reference (browser error)");
    expect(container.textContent).not.toContain(CANARY);
    expect(screen.queryByTestId("error-digest")).toBeNull();
  });

  it("copes with a thrown value that is not an Error", () => {
    const { container } = render(createElement(ErrorBoundaryView, { error: CANARY, retry: () => {}, scope: "root" }));
    expect(container.textContent).not.toContain(CANARY);
    expect(container.textContent).toContain("No reference (browser error)");
  });

  it("uses the copy of its place: in the app it points at the menu and offers the way out", () => {
    const app = render(createElement(ErrorBoundaryView, { error: serverError(), retry: () => {}, scope: "app" }));
    expect(screen.getByText("This page couldn't load. Try again, or pick another page from the menu.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to Time tracker" }).getAttribute("href")).toBe("/tracker");
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    app.unmount();

    render(createElement(ErrorBoundaryView, { error: serverError(), retry: () => {}, scope: "root" }));
    expect(screen.getByText("This page couldn't load. Try again in a moment.")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("sets the page title while it shows, and gives the old one back when it goes (a successful Try again)", () => {
    document.title = "Time tracker · Hourglass";
    const view = render(createElement(ErrorBoundaryView, { error: serverError(), retry: () => {}, scope: "app" }));
    expect(document.title).toBe("Something went wrong · Hourglass");
    view.unmount();
    expect(document.title).toBe("Time tracker · Hourglass");
  });

  it("Try again calls retry, and shows the spinner with aria-busy until the retry settles", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const retried = vi.fn();

    // Stands in for Next's retry(): a transition that suspends until the refetch lands.
    function Harness() {
      const [waiting, setWaiting] = useState(false);
      const retry = () => {
        retried();
        startTransition(() => setWaiting(true));
      };
      return createElement(
        "div",
        null,
        createElement(ErrorBoundaryView, { error: serverError(), retry, scope: "app" }),
        createElement(Suspense, { fallback: null }, waiting ? createElement(Waits) : null),
      );
    }
    function Waits() {
      use(gate);
      return null;
    }

    render(createElement(Harness));
    const button = screen.getByRole("button", { name: "Try again" });
    expect(button.hasAttribute("aria-busy")).toBe(false);

    await act(async () => button.click());
    expect(retried).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Try again" }).getAttribute("aria-busy")).toBe("true");
    expect(screen.getByRole("button", { name: "Try again" }).querySelector("svg[data-slot='spinner']")).not.toBeNull();

    await act(async () => release());
    expect(screen.getByRole("button", { name: "Try again" }).hasAttribute("aria-busy")).toBe(false);
  });
});
