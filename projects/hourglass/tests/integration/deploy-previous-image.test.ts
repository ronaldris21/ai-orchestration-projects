// CLK-235: every worktree shares one Docker image cache, so the newest image can be another branch's, expecting
// migrations this checkout doesn't have. Planted for real: a commit outside HEAD's history and images newer than any
// ancestor's, in a repository of this test's own so no other run's `hourglass` listing sees them.
import { execFileSync, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { afterAll, expect, it } from "vitest";
import { registerCleanup } from "../../scripts/lib/cleanup";
import { localPreviousImage } from "./helpers/previous-image";

const repository = `hourglass-ancestry-${process.pid}-${randomBytes(3).toString("hex")}`;
const git = (...args: string[]) =>
  execFileSync("git", args, { env: { ...process.env, GIT_AUTHOR_NAME: "clk235", GIT_AUTHOR_EMAIL: "clk235@example.test", GIT_COMMITTER_NAME: "clk235", GIT_COMMITTER_EMAIL: "clk235@example.test" } })
    .toString()
    .trim();
const planted: string[] = [];
/** An empty image (1024 zero bytes are an empty tar) tagged like a deploy image of `sha`, created now. */
const plant = (sha: string) => {
  const ref = `${repository}:${sha.slice(0, 12)}`;
  planted.push(ref);
  execFileSync("docker", ["import", "-", ref], { input: Buffer.alloc(1024), stdio: ["pipe", "ignore", "pipe"] });
};
const removePlanted = () => void (planted.length && spawnSync("docker", ["rmi", "--force", ...planted]));
const unregister = registerCleanup(removePlanted);

afterAll(() => {
  removePlanted();
  unregister();
});

it.skipIf(spawnSync("docker", ["info"]).status !== 0)("a newer image of a commit outside HEAD's history is ignored", async () => {
  const ancestor = git("rev-parse", "HEAD~1");
  const foreign = git("commit-tree", "HEAD^{tree}", "-p", "HEAD~1", "-m", "another branch");
  plant(ancestor);
  await new Promise((r) => setTimeout(r, 1_100)); // `docker images` orders by creation time, in whole seconds
  plant(foreign);

  const { images, prev } = localPreviousImage(repository);
  expect([...images]).toEqual([foreign.slice(0, 12), ancestor.slice(0, 12)]); // the foreign one really is the newest
  expect(spawnSync("git", ["merge-base", "--is-ancestor", foreign, "HEAD"]).status).toBe(1);
  expect(prev).toBe(ancestor.slice(0, 12));
});
