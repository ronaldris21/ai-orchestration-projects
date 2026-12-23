// @vitest-environment jsdom
import { act } from "react";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import GlobalError from "./global-error";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function prefersDark(dark: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: dark && query.includes("dark"), media: query, addEventListener() {}, removeEventListener() {} }));
}

async function renderGlobalError() {
  const root = createRoot(document);
  await act(async () => root.render(createElement(GlobalError, { error: Object.assign(new Error("x"), { digest: "99" }), retry: () => {} })));
  return root;
}

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.className = "";
});

describe("global-error", () => {
  it("follows the OS: dark when it prefers dark, light otherwise, with no inline script", async () => {
    prefersDark(true);
    let root = await renderGlobalError();
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(document.documentElement.style.colorScheme).toBe("light dark");
    expect(document.querySelector("script")).toBeNull();
    expect(document.querySelector("h1")?.textContent).toBe("Something went wrong");
    expect(document.body.textContent).toContain("Hourglass couldn't load. Try again in a moment.");
    await act(async () => root.unmount());

    document.documentElement.className = "";
    prefersDark(false);
    root = await renderGlobalError();
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    await act(async () => root.unmount());
  });
});
