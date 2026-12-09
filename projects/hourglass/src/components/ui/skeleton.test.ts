import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Skeleton, SkeletonRegion } from "./skeleton";

describe("Skeleton", () => {
  it("is a muted block that is static under prefers-reduced-motion", () => {
    const html = renderToStaticMarkup(createElement(Skeleton, { className: "h-4 w-24" }));
    expect(html).toContain("bg-muted");
    expect(html).toContain("animate-pulse");
    expect(html).toContain("motion-reduce:animate-none");
    expect(html).toContain('aria-hidden="true"');
  });

  it("the region announces loading, and waits before it appears so fast loads never flash it", () => {
    const html = renderToStaticMarkup(createElement(SkeletonRegion, { label: "Loading clients" }, createElement(Skeleton)));
    expect(html).toContain('role="status"');
    expect(html).toContain("Loading clients");
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain("skeleton-region");
  });
});
