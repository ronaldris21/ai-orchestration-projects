// CLK-234: cva only concatenates, so without cn() the base `border-transparent` beats the outline variant's `border-input`.
import { join } from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const root = join(import.meta.dirname, "../..");
const eslint = new ESLint({ cwd: root });
const fixture = join(root, "src/components/fixture.tsx");

async function lint(code: string) {
  const [result] = await eslint.lintText(code, { filePath: fixture });
  const messages = (result?.messages ?? []).filter((m) => m.ruleId === "hourglass/button-variants-in-cn");
  return { filePath: result?.filePath, messages };
}

const bare = {
  "a className attribute": 'export const A = () => <a className={buttonVariants({ variant: "outline" })} />;',
  "a template literal": 'export const a = `${buttonVariants({ variant: "outline" })} w-full`;',
  "string concatenation": 'export const a = buttonVariants({ variant: "outline" }) + " w-full";',
  "a className passed to the call": 'export const a = buttonVariants({ variant: "outline", className: "w-full" });',
};

describe("buttonVariants() outside cn() lint", { timeout: 30_000 }, () => {
  it.each(Object.entries(bare))("fails on %s, naming the file", async (_, code) => {
    const { filePath, messages } = await lint(code);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.message).toContain("cn(buttonVariants(");
    expect(filePath).toBe(fixture);
  });

  it("allows the call as an argument of cn()", async () => {
    const { messages } = await lint('export const a = cn(buttonVariants({ variant: "outline" }), "w-full");');
    expect(messages).toEqual([]);
  });
});
