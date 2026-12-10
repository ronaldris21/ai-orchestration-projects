// Reads the ENV of the Dockerfile's `runtime` stage. It reads only the plain `ENV K=V K=V` form and throws on anything
// else (a `\` continuation, the legacy `ENV key value` form, quotes), so a setting it can't see never passes as absent.

const UNREADABLE = "cannot read this Dockerfile ENV line; use plain `ENV K=V K=V` without quotes or continuations";

export function runtimeStageEnv(dockerfile: string): Record<string, string> {
  const stage: string[] = [];
  let inRuntime = false;
  let found = false;
  for (const line of dockerfile.split("\n")) {
    const from = /^\s*FROM\s+\S+(?:\s+AS\s+(\S+))?/i.exec(line);
    if (from) {
      inRuntime = from[1]?.toLowerCase() === "runtime";
      found ||= inRuntime;
      continue;
    }
    if (inRuntime) stage.push(line);
  }
  if (!found) throw new Error("no `runtime` stage in the Dockerfile");
  const env: Record<string, string> = {};
  for (const line of stage) {
    if (!/^\s*ENV\s/i.test(line)) continue;
    for (const pair of line.replace(/^\s*ENV\s+/i, "").trim().split(/\s+/)) {
      const m = /^([A-Za-z_][A-Za-z0-9_]*)=([^\s"'\\]*)$/.exec(pair);
      if (!m) throw new Error(`${UNREADABLE}: ${line}`);
      env[m[1]!] = m[2]!;
    }
  }
  return env;
}
