// Throwaway stand-ins for db-prod (CLK-68): compose projects `hgci-<pid>-<hex>-<n>` with one `db-prod` service, their
// own volume and a 127.0.0.1 port, never a clockify container. Everything they create is removed by `teardown()`,
// also on SIGINT/SIGTERM.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerCleanup } from "../../../scripts/lib/cleanup";
import type { DbReconcile, MemSettings } from "../../../scripts/lib/deploy/db-container";

export const docker = (...args: string[]) => spawnSync("docker", args, { encoding: "utf8" });

export type StandIn = { project: string; base: string; url: string };

export function dbStandIns() {
  const runId = `${process.pid}-${randomBytes(3).toString("hex")}`;
  const dir = mkdtempSync(join(tmpdir(), `hgci-standin-${runId}-`));
  const projects: string[] = [];
  const images: string[] = [];

  const teardown = () => {
    for (const p of projects) docker("compose", "-p", p, "-f", join(dir, `${p}.yml`), "down", "-v", "--timeout", "5");
    for (const p of projects) for (const id of docker("ps", "-aq", "--filter", `label=com.docker.compose.project=${p}`).stdout.split("\n").filter(Boolean)) docker("rm", "-f", id);
    for (const i of images) docker("image", "rm", "-f", i);
    rmSync(dir, { recursive: true, force: true });
  };
  const unregister = registerCleanup(teardown);

  /** Base file: service db-prod, trust auth on 127.0.0.1 only, a fast healthcheck, no memory settings. */
  function baseFile(project: string, image: string, port: number): string {
    const file = join(dir, `${project}.yml`);
    const lines = [
      "services:",
      "  db-prod:",
      `    image: ${image}`,
      "    environment: { POSTGRES_USER: ci, POSTGRES_DB: ci, POSTGRES_HOST_AUTH_METHOD: trust }",
      `    ports: ["127.0.0.1:${port}:5432"]`,
      "    volumes: [db-prod:/var/lib/postgresql]",
      `    labels: { hourglass.role: db-reconcile-test, hourglass.owner-pid: "${process.pid}" }`,
      "    healthcheck:",
      '      test: ["CMD-SHELL", "pg_isready -U ci -d ci"]',
      "      interval: 1s",
      "      timeout: 3s",
      "      retries: 60",
      "volumes:",
      "  db-prod:",
    ];
    writeFileSync(file, `${lines.join("\n")}\n`);
    return file;
  }

  /** Starts a stand-in on a random 55xxx port; docker's bind decides, a clash retries with another port. */
  function start(image = "postgres:18-alpine"): StandIn {
    const project = `hgci-${runId}-${projects.length}`;
    projects.push(project);
    let last = "";
    for (let attempt = 0; attempt < 10; attempt++) {
      const port = 55000 + Math.floor(Math.random() * 1000);
      const base = baseFile(project, image, port);
      const r = docker("compose", "-p", project, "-f", base, "up", "--detach", "--wait", "--wait-timeout", "90");
      if (r.status === 0) return { project, base, url: `postgres://ci@127.0.0.1:${port}/ci` };
      last = r.stderr;
      docker("compose", "-p", project, "-f", base, "down", "-v", "--timeout", "5");
      if (!/port is already allocated|address already in use/i.test(last)) break;
    }
    throw new Error(`stand-in did not start: ${last}`);
  }

  /** The `DbReconcile` for a stand-in, with `settings` (the real db-prod's) as an overlay; `image` overrides compose's. */
  function reconcileFor(s: StandIn, settings: MemSettings, opts: { image?: string; volume?: string } = {}): DbReconcile {
    const file = join(dir, `${s.project}.overlay.yml`);
    const lines = ["services:", "  db-prod:", `    oom_score_adj: ${settings.oomScoreAdj}`, `    mem_reservation: ${settings.memoryReservation}`];
    if (settings.memory) lines.push(`    mem_limit: ${settings.memory}`, `    memswap_limit: ${settings.memorySwap}`);
    if (settings.stopTimeoutS !== null) lines.push(`    stop_grace_period: ${settings.stopTimeoutS}s`);
    if (opts.image) lines.push(`    image: ${opts.image}`);
    writeFileSync(file, `${lines.join("\n")}\n`);
    return {
      composeArgs: ["-p", s.project, "-f", s.base, "-f", file],
      service: "db-prod",
      dbUrl: s.url,
      expect: { project: s.project, volume: opts.volume ?? `${s.project}_db-prod` },
    };
  }

  /** A local image with another id than postgres:18-alpine (built from it, no download). */
  function otherImage(): string {
    const tag = `hgci-pg-${runId}`;
    images.push(tag);
    const built = spawnSync("docker", ["build", "--quiet", "--tag", tag, "-"], { input: "FROM postgres:18-alpine\nLABEL hourglass.role=db-reconcile-test\n", encoding: "utf8" });
    if (built.status !== 0) throw new Error(`could not build ${tag}: ${built.stderr}`);
    return tag;
  }

  /** Ids of every container of a stand-in project (running or not), straight from docker. */
  const containersOf = (s: StandIn) => docker("ps", "-aq", "--no-trunc", "--filter", `label=com.docker.compose.project=${s.project}`).stdout.split("\n").filter(Boolean);

  return { runId, start, reconcileFor, otherImage, containersOf, teardown: () => (teardown(), unregister()) };
}
