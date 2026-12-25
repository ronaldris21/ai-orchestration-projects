import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export const DB_BOUNDARY_MESSAGE = "Import from @/server/<domain>, which takes the caller from getContext().";
export const FORMAT_BOUNDARY_MESSAGE = "Format through useFormat() / createFormatter() from @/lib/format (CLK-19).";

const dbImportPatterns = [{ group: ["@/db", "@/db/*", "**/db", "**/db/*"], message: DB_BOUNDARY_MESSAGE }];
const ownFormatting = [
  ["date-fns-tz", ["formatInTimeZone", "format"]],
  ["date-fns", ["format"]],
  ["@/lib/time", ["formatDuration", "dayLabel"]],
].map(([name, importNames]) => ({ name, importNames, message: FORMAT_BOUNDARY_MESSAGE }));

/** Quality ratchet rules (CLK-58). Warnings, on only for `pnpm quality` (QUALITY=1) so `lint` stays at --max-warnings 0. */
export const QUALITY_RULES = {
  complexity: ["warn", 10],
  "max-depth": ["warn", 4],
  "max-lines-per-function": ["warn", { max: 80, skipBlankLines: true, skipComments: true }],
  "max-params": ["warn", 4],
};

// CLK-91: an eslint-disable that lets a sleep through says why, after " -- ". tests/unit/wait-exemptions.test.ts counts them.
const exemptionNeedsReason = {
  create: (context) => ({
    Program() {
      for (const comment of context.sourceCode.getAllComments()) {
        const directive = /^\s*eslint-disable(?:-next-line|-line)?(?![\w-])([^]*)$/.exec(comment.value);
        if (!directive) continue;
        const [rules, ...reason] = directive[1].split(/\s-{2,}(?:\s|$)/);
        const names = rules.split(",").map((rule) => rule.trim());
        const coversSleeps = rules.trim() === "" || names.includes("no-restricted-properties");
        if (coversSleeps && !reason.join("").trim()) {
          context.report({ loc: comment.loc, message: "This eslint-disable lets waitForTimeout through: give its reason after ' -- ' (CLK-91)." });
        }
      }
    },
  }),
};

// CLK-234: a local rule, because a second `no-restricted-syntax` block would replace the data-access one.
const hourglassPlugin = {
  rules: {
    "button-variants-in-cn": {
      create: (context) => ({
        "CallExpression[callee.name='buttonVariants']:not(CallExpression[callee.name='cn'] > CallExpression)": (node) =>
          context.report({ node, message: "Write cn(buttonVariants(...)): without cn() the outline variant loses its border." }),
      }),
    },
  },
};

const qualityBlock = process.env.QUALITY === "1"
  ? [{ files: ["src/**/*.{ts,tsx}"], ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"], rules: QUALITY_RULES }]
  : [];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    ignores: ["src/server/**", "src/db/**", "scripts/**", "tests/**", "**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    rules: {
      "no-restricted-imports": ["error", { patterns: dbImportPatterns }],
      "no-restricted-syntax": [
        "error",
        { selector: String.raw`ImportExpression[source.value=/^(@\/db|(\.{1,2}\/)+(.*\/)?db)(\/|$)/]`, message: DB_BOUNDARY_MESSAGE },
      ],
    },
  },
  // Flat config replaces a rule's options per file, so this block repeats the DB patterns.
  {
    files: ["src/components/**/*.{ts,tsx}", "src/app/**/*.{ts,tsx}"],
    ignores: ["**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: dbImportPatterns, paths: ownFormatting }] },
  },
  { files: ["src/**/*.{ts,tsx}"], rules: { "no-console": "error" } },
  { files: ["src/**/*.{ts,tsx}"], plugins: { hourglass: hourglassPlugin }, rules: { "hourglass/button-variants-in-cn": "error" } },
  { files: ["src/instrumentation.ts", "src/lib/error-log.ts", "src/**/*.test.{ts,tsx}"], rules: { "no-console": "off" } },
  {
    files: ["tests/e2e/**/*.ts"],
    ignores: ["tests/e2e/fixtures/csp.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@playwright/test",
              importNames: ["test"],
              message: "Import test from tests/e2e/fixtures (CSP violation collector, CLK-97).",
            },
          ],
        },
      ],
    },
  },
  // CLK-91: a fixed sleep flakes on a loaded machine. No other block sets this rule, so nothing replaces it.
  {
    files: ["tests/**"],
    plugins: { "hourglass-tests": { rules: { "exemption-needs-reason": exemptionNeedsReason } } },
    rules: {
      "hourglass-tests/exemption-needs-reason": "error",
      "no-restricted-properties": [
        "error",
        {
          property: "waitForTimeout",
          message: "Wait for the state you need (expect, expect.poll, page.clock). An eslint-disable needs its reason after -- and a reviewer's yes (CLK-91).",
        },
      ],
    },
  },
  ...qualityBlock,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
