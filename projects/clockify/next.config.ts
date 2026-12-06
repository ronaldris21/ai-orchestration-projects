import { execSync } from "node:child_process";
import type { NextConfig } from "next";

// The app version is the git SHA it was built from. Docker builds have no .git, so they pass GIT_SHA as a build arg.
function gitSha(): string {
  if (process.env.GIT_SHA) return process.env.GIT_SHA;
  try {
    return execSync("git rev-parse --short HEAD", { stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
  } catch {
    return "unknown";
  }
}

const root = process.cwd();

const nextConfig: NextConfig = {
  output: "standalone",
  outputFileTracingRoot: root,
  env: { APP_VERSION: gitSha() },
  turbopack: {
    root,
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
