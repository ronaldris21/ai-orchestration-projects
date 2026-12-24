import { execFileSync, spawnSync } from "node:child_process";

/**
 * The image of the newest earlier commit in HEAD's own history, or "" if none has one. Every worktree shares one Docker
 * image cache, so the newest image can be another branch's and expect migrations this checkout doesn't have.
 * `history` is `git rev-list HEAD`, HEAD first.
 */
export function previousImage(tags: ReadonlySet<string>, history: readonly string[]): string {
  return history.slice(1).map((sha) => sha.slice(0, 12)).find((tag) => tags.has(tag)) ?? "";
}

/** `previousImage` over the local `<repository>:<sha12>` images and this checkout's history. */
export function localPreviousImage(repository = "hourglass") {
  const listed = spawnSync("docker", ["images", repository, "--format", "{{.Tag}}"], { encoding: "utf8" }).stdout ?? "";
  const images = new Set(listed.split("\n").filter((t) => /^[0-9a-f]{12}$/.test(t)));
  return { images, prev: previousImage(images, execFileSync("git", ["rev-list", "HEAD"]).toString().split("\n")) };
}
