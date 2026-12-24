// Compose targets that assertComposeTarget must refuse. `dir` is a directory outside the project (a valid stand-in's home).
import { join } from "node:path";
import { COMPOSE_FILE, type ComposeTarget, REAL_COMPOSE } from "../../../scripts/lib/deploy/docker";

const base = { url: "http://127.0.0.1:1", publicUrl: "http://127.0.0.1:1", probeUrls: ["http://127.0.0.1:1"], env: "ci-standin" };

export function standIn(dir: string, over: Partial<ComposeTarget> = {}): ComposeTarget {
  return { kind: "compose", name: "app-ci-abc", tagVar: "HGCI_TAG", ...base, compose: { file: join(dir, "compose.yml"), project: "hgci-0123abcd" }, ...over };
}

export function badTargets(dir: string): { name: string; target: ComposeTarget }[] {
  const inProject = join(COMPOSE_FILE, "..", "docker-compose.app-dev.yml");
  return [
    { name: "REAL_COMPOSE with an app-ci name", target: standIn(dir, { compose: REAL_COMPOSE }) },
    { name: "a copy of REAL_COMPOSE named app-prod", target: { kind: "compose", name: "app-prod", tagVar: "HOURGLASS_PROD_TAG", ...base, compose: { ...REAL_COMPOSE } } },
    { name: "REAL_COMPOSE with another tagVar", target: { kind: "compose", name: "app-test", tagVar: "PATH", ...base, compose: REAL_COMPOSE } },
    { name: "a stand-in on the real compose file", target: standIn(dir, { compose: { file: COMPOSE_FILE, project: "hgci-0123abcd" } }) },
    { name: "a stand-in on the app-dev overlay", target: standIn(dir, { compose: { file: inProject, project: "hgci-0123abcd" } }) },
    { name: "a stand-in on a relative file", target: standIn(dir, { compose: { file: "compose.yml", project: "hgci-0123abcd" } }) },
    { name: "a stand-in without a project", target: standIn(dir, { compose: { file: join(dir, "compose.yml") } }) },
    { name: "a stand-in on project clockify", target: standIn(dir, { compose: { file: join(dir, "compose.yml"), project: "clockify" } }) },
    { name: "a stand-in on a project that is not hgci-<8 hex>", target: standIn(dir, { compose: { file: join(dir, "compose.yml"), project: "hgci-xyz" } }) },
    { name: "a stand-in not named app-ci-*", target: standIn(dir, { name: "app-x" }) },
    { name: "a stand-in named after app-prod", target: standIn(dir, { name: "app-ci-app-prod" }) },
    { name: "a stand-in whose tagVar is PATH", target: standIn(dir, { tagVar: "PATH" }) },
  ];
}
