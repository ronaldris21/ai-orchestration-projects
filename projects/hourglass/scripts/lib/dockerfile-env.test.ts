import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runtimeStageEnv } from "./dockerfile-env";
import { E2E_SERVER_SETTINGS, IMAGE_RUNTIME_ENV } from "./e2e-server";
import { PROJECT_ROOT } from "./env";

const dockerfile = (extraRuntimeLine = "") => `FROM node:24-alpine AS build
ENV GIT_SHA=$GIT_SHA NEXT_TELEMETRY_DISABLED=1
FROM node:24-alpine AS runtime
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
${extraRuntimeLine}
USER app
`;

describe("the image's runtime ENV", () => {
  const real = readFileSync(join(PROJECT_ROOT, "Dockerfile"), "utf8");

  it("is exactly IMAGE_RUNTIME_ENV: no app setting (HOURGLASS_CSP, APP_ENV) lives in the image", () => {
    expect(runtimeStageEnv(real)).toEqual(IMAGE_RUNTIME_ENV);
  });

  it("agrees with the NODE_ENV that the e2e servers run with", () => {
    expect(IMAGE_RUNTIME_ENV.NODE_ENV).toBe(E2E_SERVER_SETTINGS.NODE_ENV);
  });
});

describe("runtimeStageEnv", () => {
  it("reads the ENV lines of the runtime stage only", () => {
    expect(runtimeStageEnv(dockerfile())).toEqual({ NODE_ENV: "production", NEXT_TELEMETRY_DISABLED: "1", PORT: "3000", HOSTNAME: "0.0.0.0" });
  });

  it("sees a setting added to the runtime stage (the red demo: ENV HOURGLASS_CSP=report-only)", () => {
    expect(runtimeStageEnv(dockerfile("ENV HOURGLASS_CSP=report-only"))).toMatchObject({ HOURGLASS_CSP: "report-only" });
    expect(runtimeStageEnv(dockerfile("ENV HOURGLASS_CSP=report-only"))).not.toEqual(IMAGE_RUNTIME_ENV);
  });

  it.each([
    ["a line continuation", "ENV A=1 \\\n  B=2"],
    ["the legacy `ENV key value` form", "ENV HOURGLASS_CSP report-only"],
    ["a quoted value", 'ENV HOURGLASS_CSP="report-only"'],
    ["a single-quoted value", "ENV HOURGLASS_CSP='report-only'"],
  ])("fails closed on %s", (_name, line) => {
    expect(() => runtimeStageEnv(dockerfile(line))).toThrow(/cannot read/i);
  });

  it("fails when there is no runtime stage", () => {
    expect(() => runtimeStageEnv("FROM node:24-alpine AS build\n")).toThrow(/runtime/);
  });
});
