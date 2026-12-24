import { describe, expect, it } from "vitest";
import { previousImage } from "../integration/helpers/previous-image";

const [head, parent, grandparent, otherBranch] = ["a", "b", "c", "d"].map((c) => c.repeat(40)) as [string, string, string, string];
const tag = (sha: string) => sha.slice(0, 12);
const history = [head, parent, grandparent];

describe("previousImage (the stand-in deploy's starting image)", () => {
  it("never takes another branch's image: it can expect migrations this checkout doesn't have", () => {
    expect(previousImage(new Set([tag(otherBranch), tag(grandparent)]), history)).toBe(tag(grandparent));
    expect(previousImage(new Set([tag(otherBranch)]), history)).toBe("");
  });

  it("takes the newest earlier commit that has an image, not HEAD itself", () => {
    expect(previousImage(new Set([tag(grandparent), tag(parent), tag(head)]), history)).toBe(tag(parent));
    expect(previousImage(new Set([tag(head)]), history)).toBe("");
  });
});
