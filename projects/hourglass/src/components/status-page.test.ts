// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { NotFoundView } from "./not-found-view";
import { StatusPage } from "./status-page";

afterEach(cleanup);

describe("StatusPage", () => {
  it("is one h1 at the page-title size, a sentence, and an icon that screen readers skip", () => {
    const { container } = render(createElement(StatusPage, { tone: "not-found", title: "Page not found", description: "Gone." }));
    const h1 = screen.getByRole("heading", { level: 1, name: "Page not found" });
    expect(h1.className).toContain("text-2xl");
    expect(h1.className).toContain("font-semibold");
    expect(h1.className).toContain("tracking-tight");
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.getByText("Gone.").className).toContain("text-muted-foreground");
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("colors the icon by tone, on tokens only", () => {
    const { container, rerender } = render(createElement(StatusPage, { tone: "error", title: "t", description: "d" }));
    const circle = () => container.querySelector("svg")!.parentElement!;
    expect(circle().className).toContain("text-destructive");
    expect(circle().className).toContain("bg-muted");
    rerender(createElement(StatusPage, { tone: "not-found", title: "t", description: "d" }));
    expect(circle().className).toContain("text-muted-foreground");
    expect(container.innerHTML).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(|oklch\(/i);
  });

  it("shows the reference under the actions only when one is given", () => {
    const { container, rerender } = render(createElement(StatusPage, { tone: "error", title: "t", description: "d" }));
    expect(container.textContent).not.toContain("Reference");
    rerender(createElement(StatusPage, { tone: "error", title: "t", description: "d", reference: "Reference: abc" }));
    expect(screen.getByText("Reference: abc").className).toContain("text-xs");
  });
});

describe("NotFoundView", () => {
  it.each(["app", "root"] as const)("%s: says what happened and links back to the time tracker, with no status code", (scope) => {
    const { container } = render(createElement(NotFoundView, { scope }));
    expect(screen.getByRole("heading", { level: 1, name: "Page not found" })).toBeTruthy();
    expect(screen.getByText("The link may be broken, or the page may have moved.")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Go to Time tracker" }).getAttribute("href")).toBe("/tracker");
    expect(container.textContent).not.toMatch(/\b404\b/);
  });

  it("root carries the logo, because no shell renders there; app does not", () => {
    const root = render(createElement(NotFoundView, { scope: "root" }));
    expect(root.container.textContent).toContain("Hourglass");
    root.unmount();
    const app = render(createElement(NotFoundView, { scope: "app" }));
    expect(app.container.textContent).not.toContain("Hourglass");
  });
});
