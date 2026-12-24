// CLK-49: every server entry point parses its arguments with zod, and no schema takes an unbounded string or date.
// The rules are in ./support/input-boundary.ts; the only exemptions are in ./input-boundary.exemptions.ts.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { EXEMPT, TODO } from "./input-boundary.exemptions";
import { analyzeInputs } from "./support/input-boundary";

const root = join(import.meta.dirname, "../..");

describe("server entry points and their schemas", { timeout: 120_000 }, () => {
  const { problems, actions } = analyzeInputs(root);
  const listed = new Set([...Object.keys(EXEMPT), ...Object.keys(TODO)]);

  it("parse every argument with zod and bound every string and date", () => {
    const open = problems.filter((p) => !listed.has(p.key)).map((p) => `${p.message}   [${p.key}]`);
    expect(open, "parse the argument with a schema from @/lib/input, or bound the schema (docs: CLAUDE.md, Rules and their enforcers)").toEqual([]);
  });

  it("are all fed the garbage set", () => {
    const suite = readFileSync(join(root, "tests/integration/garbage-input.test.ts"), "utf8");
    expect(actions.length).toBeGreaterThan(30);
    expect(actions.filter((name) => !suite.includes(`.${name}(`)), "add an expectNoServerError line for these to tests/integration/garbage-input.test.ts").toEqual([]);
  });

  it("has no exemption or TODO left over from a fixed problem", () => {
    const found = new Set(problems.map((p) => p.key));
    expect([...listed].filter((key) => !found.has(key)), "delete these from input-boundary.exemptions.ts").toEqual([]);
  });
});

/** The walk itself, over planted files: what it must catch, and what it must let through. */
describe("the input-boundary walk", { timeout: 120_000 }, () => {
  const action = (body: string) => `"use server";\nimport { z } from "zod";\n${body}`;
  const planted = analyzeInputs(root, {
    "src/app/plant/actions.ts": action(`
      import { createTag } from "@/server/tags";
      const name = z.string().max(10);
      export async function unparsed(value: unknown) { return String(value); }
      export async function half(id: unknown, value: unknown) { return [name.safeParse(value), id]; }
      export async function lookalike(value: string) { return [JSON.parse(value), Date.parse(value)]; }
      export async function direct(value: unknown) { return name.safeParse(value); }
      export async function throughLocals(form: FormData) { const raw = form.get("n"); const copy = { raw }; return name.safeParse(copy.raw); }
      export async function delegated(value: unknown) { return createTag({ workspace: { id: "w" }, role: "owner" }, { name: value }); }
      export async function ignores(_previous: unknown) { return 1; }
    `),
    "src/app/plant/page.tsx": `export default async function Page({ searchParams }: { searchParams: Promise<{ q?: string }> }) { return (await searchParams).q ?? null; }`,
    "src/app/plant/layout.tsx": `export default function Layout({ children }: { children: string }) { return children; }`,
    "src/app/plant/api/route.ts": `export async function POST(request: Request) { return new Response(await request.text()); }`,
    "src/server/plant.ts": `import "server-only";
      import { z } from "zod";
      export const loose = z.object({ name: z.string().trim(), at: z.date().min(new Date(0)), on: z.iso.date(), link: z.url() });
      export const tight = z.object({ name: z.string().max(5), at: z.date().min(new Date(0)).max(new Date(1)), on: z.iso.date().refine(Boolean), id: z.guid() });`,
    "src/app/plant/gap/route.ts": `
      const wrap = <T>(fn: T) => fn;
      export const dynamic = "force-dynamic";
      export const POST = wrap(async (request: Request) => new Response(await request.text()));`,
    "src/app/plant/gap/page.tsx": `
      type Props = { searchParams: Promise<{ q?: string }> };
      const wrap = <T,>(fn: T) => fn;
      export const metadata = { title: "x" };
      export const generateMetadata = wrap(async ({ searchParams }: Props) => ({ title: (await searchParams).q }));
      export default wrap(async ({ searchParams }: Props) => (await searchParams).q ?? null);`,
    "src/server/plant-gap.ts": `import "server-only";
      import { z } from "zod";
      export const anything = z.any();
      export const unsure = z.unknown();
      export const made = z.custom<string>();
      export const inside = z.object({ a: z.any() });
      const range = z.date().min(new Date(0)).max(new Date(1));
      export const piped = z.object({ from: z.date().pipe(range), to: z.date() });`,
    "src/server/plant-gap-subpath.ts": `import "server-only";
      import { z } from "zod/v4";
      export const sub = z.string();`,
    "src/server/plant-gap-imports.ts": `import "server-only";
      import { string } from "zod";
      import * as ns from "zod/v4";
      import whole from "zod";
      import { type ZodType, z as schema } from "zod";
      import type { ZodError } from "zod/v4";
      export const named = string();
      export const fine: ZodType<string> = schema.string().max(1);
      export type Refusal = ZodError;
      export const used = [ns, whole];`,
  }).problems.filter((p) => p.key.includes("plant"));
  const gap = (p: { key: string }) => p.key.includes("plant/gap") || p.key.includes("plant-gap");
  const found = planted.filter((p) => !gap(p));

  it("catches unparsed arguments of actions, pages and route handlers, and unbounded strings and dates", () => {
    expect(found.map((p) => p.key).sort()).toEqual([
      "src/app/plant/actions.ts:half(id)",
      "src/app/plant/actions.ts:lookalike(value)",
      "src/app/plant/actions.ts:unparsed(value)",
      "src/app/plant/api/route.ts:POST(request)",
      "src/app/plant/page.tsx:default(searchParams)",
      "src/server/plant.ts:loose.at",
      "src/server/plant.ts:loose.link",
      "src/server/plant.ts:loose.name",
      "src/server/plant.ts:loose.on",
    ]);
  });

  it("catches what used to pass unread: wrapped routes and pages, unchecked schemas, and other ways to import zod", () => {
    expect(planted.filter(gap).map((p) => p.key).sort()).toEqual([
      "src/app/plant/gap/page.tsx:default",
      "src/app/plant/gap/page.tsx:generateMetadata",
      "src/app/plant/gap/route.ts:POST",
      "src/server/plant-gap-imports.ts:zod(* as ns)",
      "src/server/plant-gap-imports.ts:zod(string)",
      "src/server/plant-gap-imports.ts:zod(whole)",
      "src/server/plant-gap-subpath.ts:sub",
      "src/server/plant-gap.ts:anything",
      "src/server/plant-gap.ts:inside.a",
      "src/server/plant-gap.ts:made",
      "src/server/plant-gap.ts:piped.to",
      "src/server/plant-gap.ts:unsure",
    ]);
  });
});
