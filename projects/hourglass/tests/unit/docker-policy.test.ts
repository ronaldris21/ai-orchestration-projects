import { describe, expect, it } from "vitest";
import { type PolicyCtx, checkDocker, mutatesWithoutService, namesProd } from "./helpers/docker-policy";

const FILE = "/tmp/hgci-x/compose.yml";
const PROJECT = "hgci-0123abcd";
const APP = "app-ci-abc";
const APP_ID = "a".repeat(64);
const DEV_ID = "d".repeat(64);
const TEST_ID = "e".repeat(64);
const ctx: PolicyCtx = {
  composeFile: FILE,
  project: PROJECT,
  services: new Set([APP]),
  liveServices: new Set(["db-dev", "db-test"]),
  refs: new Map([
    [APP_ID, APP],
    [DEV_ID, "db-dev"],
    [TEST_ID, "db-test"],
  ]),
};
const compose = (...rest: string[]) => ["compose", "-f", FILE, "-p", PROJECT, ...rest];
const MEM = ["--memory", "134217728", "--memory-swap", "268435456", "--memory-reservation", "0"];

describe("checkDocker allows what the deploy runs", () => {
  const allowed: [string, string[]][] = [
    ["ps of the app", compose("--profile", "app", "ps", "--all", "--quiet", APP)],
    ["up of the app", compose("--profile", "app", "up", "--detach", "--no-deps", APP)],
    ["up with the flags the other way round", compose("--profile", "app", "up", "--no-deps", "--detach", APP)],
    ["up with --force-recreate, as every swap runs it (CLK-181)", compose("--profile", "app", "up", "--detach", "--no-deps", "--force-recreate", APP)],
    ["config of every profile", compose("--profile", "*", "config", "--no-env-resolution", "--format", "json")],
    ["inspect of the app's image", ["inspect", "--format", "{{.Config.Image}}", APP_ID]],
    ["inspect of a database", ["inspect", DEV_ID]],
    ["whether an app image exists (CLK-297)", ["image", "inspect", "--format", "{{.Id}}", "hourglass:0123456789ab"]],
    ["stats of a database", ["stats", "--no-stream", "--format", "{{.MemUsage}}", TEST_ID]],
    [
      "ps of a service by label",
      ["ps", "--all", "--no-trunc", "--quiet", "--filter", `label=com.docker.compose.project=${PROJECT}`, "--filter", "label=com.docker.compose.service=db-test", "--filter", "label=com.docker.compose.oneoff=False"],
    ],
    ["update of db-dev", ["update", ...MEM, DEV_ID]],
    ["update of db-test", ["update", ...MEM, TEST_ID]],
  ];
  for (const [name, argv] of allowed) it(name, () => expect(checkDocker(argv, ctx)).toBeNull());
});

describe("checkDocker refuses", () => {
  const refused: [string, string[], RegExp][] = [
    ["compose down", compose("down"), /compose down/],
    ["compose down -v", compose("down", "-v"), /compose down/],
    ["compose stop", compose("stop"), /compose stop/],
    ["compose stop of the app", compose("stop", APP), /compose stop/],
    ["compose restart", compose("restart"), /compose restart/],
    ["compose kill", compose("kill"), /compose kill/],
    ["compose rm -sf", compose("rm", "-sf"), /compose rm/],
    ["compose exec", compose("exec", "-T", "db-test", "psql"), /compose exec/],
    ["compose run", compose("run", APP), /compose run/],
    ["up without --no-deps", compose("--profile", "app", "up", "--detach", APP), /--no-deps/],
    ["up with no service", compose("--profile", "app", "up", "--detach", "--no-deps"), /exactly one service/],
    ["up of two services", compose("up", "--detach", "--no-deps", APP, "db-test"), /exactly one service/],
    ["up of a service that is not the stand-in", compose("up", "--detach", "--no-deps", "db-test"), /not allowed/],
    ["up with --force-recreate but without --no-deps", compose("up", "--detach", "--force-recreate", APP), /--no-deps/],
    ["up with --remove-orphans", compose("up", "--detach", "--no-deps", "--remove-orphans", APP), /--remove-orphans/],
    ["compose on the real infra file", ["compose", "-f", "/work/infra/docker-compose.yml", "ps", "--all", "--quiet", APP], /-f must be/],
    ["compose without -p", ["compose", "-f", FILE, "ps", "--all", "--quiet", APP], /-p/],
    ["compose without -f", ["compose", "-p", PROJECT, "ps", "--all", "--quiet", APP], /-f/],
    ["compose with two -f", ["compose", "-f", FILE, "-f", FILE, "-p", PROJECT, "ps", "--all", "--quiet", APP], /-f/],
    ["compose with another project", ["compose", "-f", FILE, "-p", "hgci-ffffffff", "ps", "--all", "--quiet", APP], /-p must be/],
    ["compose with -p clockify", ["compose", "-f", FILE, "-p", "clockify", "ps", "--all", "--quiet", APP], /names production/],
    ["compose with a joined --file=", ["compose", `--file=${FILE}`, "-p", PROJECT, "ps", "--all", "--quiet", APP], /--file=/],
    ["compose with a joined -p=", ["compose", "-f", FILE, "-p=x", "ps", "--all", "--quiet", APP], /-p=x/],
    ["compose with --project-directory", ["compose", "-f", FILE, "-p", PROJECT, "--project-directory", "/x", "ps"], /--project-directory/],
    ["compose with --env-file", ["compose", "-f", FILE, "-p", PROJECT, "--env-file", "/x", "ps"], /--env-file/],
    ["compose with --dry-run", ["compose", "--dry-run", "-f", FILE, "-p", PROJECT, "up", "--detach", "--no-deps", APP], /--dry-run/],
    ["a global --context before compose", ["--context", "x", ...compose("ps")], /leading flag/],
    ["a global -H before compose", ["-H", "tcp://x", ...compose("ps")], /leading flag/],
    ["a global --host= before compose", ["--host=tcp://x", ...compose("ps")], /leading flag/],
    ["config without the safe flags", compose("config"), /config/],
    ["docker update on the app's container", ["update", ...MEM, APP_ID], /not allowed|live/],
    ["docker update on an ID the stub never issued", ["update", ...MEM, "f".repeat(64)], /issued/],
    ["docker update with --restart", ["update", "--restart", "no", DEV_ID], /--restart/],
    ["docker update with a non-numeric limit", ["update", "--memory", "1g", DEV_ID], /digits/],
    ["docker update with two containers", ["update", ...MEM, DEV_ID, TEST_ID], /exactly one/],
    ["docker stop of a database", ["stop", DEV_ID], /stop/],
    ["docker rm of a database", ["rm", "--force", DEV_ID], /rm/],
    ["docker container rm of a database", ["container", "rm", DEV_ID], /container/],
    ["docker exec", ["exec", DEV_ID, "sh"], /exec/],
    ["docker run", ["run", "--detach", "alpine"], /run/],
    ["docker volume rm", ["volume", "rm", "x"], /volume/],
    ["docker network rm", ["network", "rm", "x"], /network/],
    ["docker image rm", ["image", "rm", "hourglass:0123456789ab"], /image is only allowed as/],
    ["docker image prune", ["image", "prune", "-f"], /image is only allowed as/],
    ["image inspect of anything but an app tag", ["image", "inspect", "--format", "{{.Id}}", "postgres:18"], /image is only allowed as/],
    ["image inspect of two images", ["image", "inspect", "--format", "{{.Id}}", "hourglass:0123456789ab", "hourglass:0123456789ab"], /image is only allowed as/],
    ["docker system prune", ["system", "prune", "-f"], /system/],
    ["docker inspect of an ID never issued", ["inspect", "b".repeat(64)], /issued/],
    ["docker inspect with --type", ["inspect", "--type", "volume", DEV_ID], /--type/],
    ["docker stats without --no-stream", ["stats", "--format", "{{.MemUsage}}", DEV_ID], /--no-stream/],
    ["docker ps with no project filter", ["ps", "--all", "--quiet"], /project/],
    ["docker ps with another project filter", ["ps", "--all", "--filter", "label=com.docker.compose.project=hgci-ffffffff"], /filter/],
    ["any token db-prod", ["inspect", "db-prod"], /names production/],
    ["any token app-prod", compose("ps", "app-prod"), /names production/],
    ["any token clockify", ["ps", "--filter", "label=com.docker.compose.project=clockify"], /names production/],
    ["no verb", [], /no verb/],
  ];
  for (const [name, argv, reason] of refused)
    it(name, () => {
      const got = checkDocker(argv, ctx);
      expect(got).not.toBeNull();
      expect(got).toMatch(reason);
    });
});

describe("namesProd", () => {
  it("flags any token naming production", () => {
    expect(namesProd(["inspect", "clockify-db-prod-1"])).toBe(true);
    expect(namesProd(["compose", "-p", "Clockify"])).toBe(true);
    expect(namesProd(["update", "app-prod"])).toBe(true);
  });
  it("lets the stand-in's own names through", () => {
    expect(namesProd(compose("ps", APP))).toBe(false);
  });
});

describe("mutatesWithoutService (the standalone tripwire)", () => {
  const f = (argv: string[]) => mutatesWithoutService([argv]);
  it("flags compose verbs that act on the whole project", () => {
    expect(f(["compose", "-f", "F", "down"])).toHaveLength(1);
    expect(f(["compose", "-f", "F", "-p", "x", "stop"])).toHaveLength(1);
    expect(f(["--context", "c", "compose", "restart"])).toHaveLength(1);
    expect(f(["compose", "-f", "F", "kill"])).toHaveLength(1);
    expect(f(["compose", "-f", "F", "rm", "-sf"])).toHaveLength(1);
    expect(f(["compose", "-f", "F", "up", "--detach"])).toHaveLength(1);
    expect(f(["compose", "-f", "F", "stop", "-t", "10"])).toHaveLength(1);
    expect(f(["compose", "-f", "F", "kill", "-s", "SIGKILL"])).toHaveLength(1);
    expect(f(["compose", "-f", "F", "down", "--rmi", "all"])).toHaveLength(1);
    expect(f(["compose", "-f", "F", "up", "--detach", "--scale", "app=2"])).toHaveLength(1);
  });
  it("lets a named service, reads and execs through", () => {
    expect(f(["compose", "-f", "F", "stop", "app-ci-x"])).toEqual([]);
    expect(f(["compose", "-f", "F", "up", "--detach", "--no-deps", "app-ci-x"])).toEqual([]);
    expect(f(["compose", "-f", "F", "exec", "-T", "db-test", "pg_dump", "-U", "x"])).toEqual([]);
    expect(f(["compose", "-f", "F", "ps", "--all"])).toEqual([]);
    expect(f(["rm", "--force", "app-ci-x"])).toEqual([]);
  });
});
