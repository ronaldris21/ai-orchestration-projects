// `pnpm pipeline status` prints what it knows as it goes, so what comes before a part that throws is still on the screen.
// Git, Docker and the deploy history are stubbed: no command runs.
import { expect, it, vi } from "vitest";

vi.mock("node:child_process", async (original) => ({ ...(await original<typeof import("node:child_process")>()), spawnSync: () => ({ stdout: "hourglass:abc  1 hour ago\n" }) }));
vi.mock("./cd/run", async (original) => ({ ...(await original<typeof import("./cd/run")>()), cdStatusLines: () => Promise.reject(new Error("no branch tips")) }));
vi.mock("./deploy/pipeline", async (original) => ({ ...(await original<typeof import("./deploy/pipeline")>()), deployedVersions: () => Promise.reject(new Error("no history")) }));
const { DEPLOY } = await import("./pipeline-commands");

it.each([
  ["beforeHealth", "no branch tips", ["app images\n  hourglass:abc  1 hour ago", "continuous deploy (origin tip as of the last fetch vs the commit /api/health reports)"]],
  ["afterHealth", "no history", ["deployed"]],
] as const)("%s gives its first lines before it throws", async (part, reason, lines) => {
  const printed: string[] = [];
  const print = async () => {
    for await (const line of await DEPLOY.status[part]()) printed.push(line);
  };
  await expect(print()).rejects.toThrow(reason);
  expect(printed).toEqual(lines);
});
