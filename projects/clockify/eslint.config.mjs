import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export const DB_BOUNDARY_MESSAGE = "Import from @/server/<domain>, which takes the caller from getContext().";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    ignores: ["src/server/**", "src/db/**", "scripts/**", "tests/**", "**/*.test.{ts,tsx}", "**/*.spec.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ group: ["@/db", "@/db/*", "**/db", "**/db/*"], message: DB_BOUNDARY_MESSAGE }] },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: String.raw`ImportExpression[source.value=/^(@\/db|(\.{1,2}\/)+(.*\/)?db)(\/|$)/]`, message: DB_BOUNDARY_MESSAGE },
      ],
    },
  },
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
