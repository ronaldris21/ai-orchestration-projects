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

const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  // Another site still gets no Referer. Not "no-referrer": under it the browser posts a form this app answers, pressed
  // before the scripts load, with "Origin: null", and Next refuses the server action with a 500 (CLK-374).
  { key: "Referrer-Policy", value: "same-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  headers: async () => [{ source: "/:path*", headers: SECURITY_HEADERS }],
  redirects: async () => [
    { source: "/", destination: "/tracker", permanent: false },
    { source: "/reports", destination: "/reports/summary", permanent: false },
  ],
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
