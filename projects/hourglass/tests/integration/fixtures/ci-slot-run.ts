// Child process for ci-slots.test.ts: a stand-in `pipeline ci` that takes a slot (argv: prefix, slot count, queue folder, optional CI_PRIORITY), prints
// "started" once it holds one, runs until a line arrives on stdin, prints "finished" and exits 0.
import { parsePriority } from "../../../scripts/lib/ci-queue";
import { withCiSlot } from "../../../scripts/lib/ci-slots";

const [prefix, slots, queueDir, priority] = process.argv.slice(2);
await withCiSlot(
  async () => {
    console.log("started");
    await new Promise<void>((resolve) => process.stdin.once("data", () => resolve()));
    console.log("finished");
  },
  { prefix, queueDir, priority: priority ? parsePriority(priority) : undefined, slots: Number(slots), backoff: () => 200 },
);
process.stdin.pause();
