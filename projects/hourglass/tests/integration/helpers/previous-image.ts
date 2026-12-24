import { execFileSync, spawnSync } from "node:child_process";

/** The image the stand-in deploy starts from, among the local `<repository>:<sha12>` images. */
export function localPreviousImage(repository = "hourglass") {
  const tags = (spawnSync("docker", ["images", repository, "--format", "{{.Tag}}"], { encoding: "utf8" }).stdout ?? "").split("\n").filter((t) => /^[0-9a-f]{12}$/.test(t));
  const head12 = execFileSync("git", ["rev-parse", "--short=12", "HEAD"]).toString().trim();
  return { images: new Set(tags), prev: tags.find((t) => t !== head12) ?? "" };
}
