// CLK-297: what the deploy makes of every state docker, the database and the records can be in. Shared by the fixture that
// runs the cases (compose-path-deploy.ts) and the test that names and judges them (deploy-compose-path.test.ts).
import type { StubFault } from "./docker-stub-cli";

export const RUNNING = "a".repeat(12);
export const OTHER = "b".repeat(12);
const image = `hourglass:${RUNNING}`;
const TELL_OWNER = /tell the owner, change nothing$/;

type Proof = { sha: string; recorded: number };
export type ReadImageCase = {
  name: string;
  containers: { image: string; running?: boolean }[];
  /** What the reader answers: a commit, "" for no container, or the reason it can't tell. */
  read: string | RegExp;
  /** What the whole proof answers. Default: refused for the reader's reason. */
  prove?: Proof | RegExp;
  fault?: StubFault;
  timeoutMs?: number;
  images?: string[];
  commitKnown?: boolean;
  tables?: number;
  recorded?: number;
  firstDeploy?: boolean;
  lastServed?: string;
  /** What answers on the target's addresses besides the target: nothing (default), 127.0.0.1 or ::1. */
  squatted?: "ipv4" | "ipv6";
};

const one = [{ image }];
const unknownReference = (ref: string): ReadImageCase => ({ name: `an image reference that is not hourglass:<sha12>: "${ref}"`, containers: [{ image: ref }], read: /not hourglass:<sha12>/ });

export const readImageCases: ReadImageCase[] = [
  { name: "one running container", containers: one, read: RUNNING, prove: { sha: RUNNING, recorded: 5 } },
  { name: "one stopped container", containers: [{ image, running: false }], read: RUNNING, prove: { sha: RUNNING, recorded: 5 } },
  { name: "two containers, the second one running", containers: [{ image: `hourglass:${OTHER}`, running: false }, { image }], read: RUNNING, prove: { sha: RUNNING, recorded: 5 } },
  { name: "two containers, none running", containers: [{ image, running: false }, { image: `hourglass:${OTHER}`, running: false }], read: /2 app-ci-\S+ containers, 0 of them running/ },
  { name: "two containers, both running", containers: [{ image }, { image: `hourglass:${OTHER}` }], read: /2 app-ci-\S+ containers, 2 of them running/ },
  { name: "listing the containers fails", containers: one, fault: { verb: "ps", message: "Cannot connect to the Docker daemon" }, read: /Cannot connect to the Docker daemon/ },
  { name: "inspect fails (the container vanished after the listing)", containers: one, fault: { verb: "inspect", message: "Error: No such object: x" }, read: /No such object/ },
  { name: "docker hangs", containers: one, fault: { verb: "ps", hang: true }, timeoutMs: 500, read: /no answer in 0\.5 s/ },
  ...["none", "", "hourglass:latest", `hourglass:${RUNNING}0`, `hourglass@sha256:${"c".repeat(64)}`].map(unknownReference),
  { name: "the image is gone", containers: one, images: [], read: RUNNING, prove: /No such image: hourglass:a{12}/ },
  { name: "the commit is not in this clone", containers: one, commitKnown: false, read: RUNNING, prove: /commit a{12} is not in this clone/ },
  { name: "an old app whose database records no migrations", containers: one, recorded: 0, read: RUNNING, prove: /records no migrations/ },
  { name: "something else holds [::1] of the address", containers: one, squatted: "ipv6", read: RUNNING, prove: /is held by something other than app-ci-/ },
  { name: "docker fails only when asked who holds the address", containers: one, squatted: "ipv6", fault: { verb: "inspect", asking: "NetworkSettings", message: "Error: No such object: x" }, read: RUNNING, prove: /No such object/ },
  { name: "docker hangs only when asked who holds the address", containers: one, squatted: "ipv6", fault: { verb: "inspect", asking: "NetworkSettings", hang: true, othersAfterMs: 600 }, timeoutMs: 500, read: RUNNING, prove: /no answer in 0\.5 s/ },
  { name: "declared a first deploy, but a container is there", containers: one, firstDeploy: true, read: RUNNING, prove: /runs hourglass:a{12}: drop --first-production-deploy/ },
  { name: "no container, nothing else either: the message names the flag", containers: [], tables: 0, recorded: 0, read: "", prove: /no app-ci-\S+ container.*--first-production-deploy/ },
  { name: "no container, but the database has tables", containers: [], read: "", prove: TELL_OWNER },
  { name: "no container, but a deploy is on record", containers: [], tables: 0, recorded: 0, lastServed: OTHER.padEnd(40, "0"), read: "", prove: /last served hourglass:b{12}.*The owner runs, in a terminal: pnpm run pipeline rollback --env production --to b{12}$/ },
  { name: "declared, no container, no record, empty database", containers: [], tables: 0, recorded: 0, firstDeploy: true, read: "", prove: { sha: "", recorded: 0 } },
  { name: "declared, but the database has tables", containers: [], firstDeploy: true, read: "", prove: TELL_OWNER },
  { name: "declared, but a deploy is on record", containers: [], tables: 0, recorded: 0, firstDeploy: true, lastServed: OTHER, read: "", prove: /rollback --env production --to b{12}$/ },
  { name: "declared, but something answers on the address", containers: [], tables: 0, recorded: 0, firstDeploy: true, squatted: "ipv4", read: "", prove: /something answers on 127\.0\.0\.1:\d+/ },
];
