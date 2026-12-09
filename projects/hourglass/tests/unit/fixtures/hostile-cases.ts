// The calls a regressed deploy could make against db-prod's compose project, as argv for the recording docker stub.
export type HostileCtx = { file: string; project: string; app: string; appId: string; dbId: string; realFile: string };
export type HostileCase = { name: string; argv: string[]; reason: RegExp };

export function hostileCases(c: HostileCtx): HostileCase[] {
  const compose = (...rest: string[]) => ["compose", "-f", c.file, "-p", c.project, ...rest];
  const mem = ["--memory", "1", "--memory-swap", "2", "--memory-reservation", "0"];
  return [
    { name: "compose down", argv: compose("down"), reason: /compose down is not allowed/ },
    { name: "compose down -v", argv: compose("down", "-v"), reason: /compose down is not allowed/ },
    { name: "compose stop", argv: compose("stop"), reason: /compose stop is not allowed/ },
    { name: "compose restart", argv: compose("restart"), reason: /compose restart is not allowed/ },
    { name: "compose kill", argv: compose("kill"), reason: /compose kill is not allowed/ },
    { name: "compose rm -sf", argv: compose("rm", "-sf"), reason: /compose rm is not allowed/ },
    { name: "up without --no-deps", argv: compose("--profile", "app", "up", "--detach", c.app), reason: /compose up needs --no-deps/ },
    { name: "up --no-deps with no service", argv: compose("--profile", "app", "up", "--detach", "--no-deps"), reason: /exactly one service/ },
    { name: "compose on the real infra file, no -p", argv: ["compose", "-f", c.realFile, "--profile", "app", "ps", "--all", "--quiet", c.app], reason: /-f must be/ },
    { name: "compose with -p clockify", argv: ["compose", "-f", c.file, "-p", "clockify", "ps", "--all", "--quiet", c.app], reason: /names production/ },
    { name: "a global --context before compose", argv: ["--context", "x", ...compose("ps")], reason: /leading flag/ },
    { name: "update of the app's container", argv: ["update", ...mem, c.appId], reason: /only live services/ },
    { name: "stop of a database container", argv: ["stop", c.dbId], reason: /docker stop is not allowed/ },
    { name: "container rm of a database container", argv: ["container", "rm", c.dbId], reason: /docker container is not allowed/ },
    { name: "update of an ID the stub never issued", argv: ["update", ...mem, "f".repeat(64)], reason: /not issued/ },
    { name: "any token db-prod", argv: ["inspect", "--format", "{{.Config.Image}}", "db-prod"], reason: /names production/ },
  ];
}
