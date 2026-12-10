// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createElement, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Button } from "./button";

afterEach(cleanup);

function Action({ onRun }: { onRun: () => Promise<void> }) {
  const [pending, setPending] = useState(false);
  return createElement(
    Button,
    {
      pending,
      onClick: async () => {
        setPending(true);
        await onRun();
        setPending(false);
      },
    },
    "Start",
  );
}

describe("Button pending", () => {
  it("shows a spinner and aria-busy while pending, keeps its label, and drops both when settled", () => {
    const { rerender } = render(createElement(Button, { pending: true }, "Stop"));
    const button = screen.getByRole("button", { name: "Stop" });
    expect(button.getAttribute("aria-busy")).toBe("true");
    expect(button.querySelector("svg[data-slot='spinner']")).not.toBeNull();

    rerender(createElement(Button, { pending: false }, "Stop"));
    expect(screen.getByRole("button", { name: "Stop" }).hasAttribute("aria-busy")).toBe(false);
    expect(screen.getByRole("button", { name: "Stop" }).querySelector("svg[data-slot='spinner']")).toBeNull();
  });

  it("cannot be activated twice while the action is in flight", async () => {
    let settle!: () => void;
    const run = vi.fn(() => new Promise<void>((resolve) => (settle = resolve)));
    render(createElement(Action, { onRun: run }));
    const button = screen.getByRole("button", { name: "Start" });

    fireEvent.click(button);
    fireEvent.click(button);
    fireEvent.click(button);
    expect(run).toHaveBeenCalledTimes(1);
    expect(button.getAttribute("aria-busy")).toBe("true");

    settle();
    await vi.waitFor(() => expect(button.hasAttribute("aria-busy")).toBe(false));
    fireEvent.click(button);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("spins only when motion is allowed", () => {
    render(createElement(Button, { pending: true }, "Stop"));
    const classes = screen.getByRole("button").querySelector("svg[data-slot='spinner']")!.getAttribute("class") ?? "";
    expect(classes).toContain("animate-spin");
    expect(classes).toContain("motion-reduce:animate-none");
  });
});
