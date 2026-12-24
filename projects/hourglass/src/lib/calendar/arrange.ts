/**
 * What is drawn for one day's blocks once the screen is known: at most `maxLanes` lanes (the rest of a cluster goes into a
 * "+N" chip), and runs of very short back-to-back entries, whose minimum-height boxes would hide each other, become one
 * chip too. Pure: minutes in, minutes out.
 */
import type { BlockEntry, DayBlock } from "./layout";

/** The narrowest lane a block is drawn in (CLK-242 brief item 1). */
export const MIN_LANE_PX = 48;

export type Drawn<T extends BlockEntry> = DayBlock<T> & {
  /** Minutes at the top of this block that a shorter block above it, drawn taller than it lasted, covers. */
  coveredMinutes: number;
};

export type Chip<T extends BlockEntry> = {
  /** `more`: entries beyond the lanes that fit. `short`: entries too brief to draw one by one at this zoom. */
  kind: "more" | "short";
  blocks: DayBlock<T>[];
  startMinute: number;
  endMinute: number;
  column: number;
  columns: number;
};

export type Arrangement<T extends BlockEntry> = { blocks: Drawn<T>[]; chips: Chip<T>[] };

/** `minMinutes` is the minutes the minimum block height stands for at the current zoom. */
export type Fit = { maxLanes: number; minMinutes: number };

const isShort = (b: DayBlock<BlockEntry>, minMinutes: number) => !b.running && b.endMinute - b.startMinute < minMinutes;

function chip<T extends BlockEntry>(kind: Chip<T>["kind"], blocks: DayBlock<T>[], column: number, columns: number): Chip<T> {
  return {
    kind,
    blocks,
    startMinute: Math.min(...blocks.map((b) => b.startMinute)),
    endMinute: Math.max(...blocks.map((b) => b.endMinute)),
    column,
    columns,
  };
}

/** Consecutive single-lane short blocks, each starting inside the box of the one before. `blocks` come in start order. */
function shortRuns<T extends BlockEntry>(blocks: DayBlock<T>[], minMinutes: number): DayBlock<T>[][] {
  const runs: DayBlock<T>[][] = [];
  let run: DayBlock<T>[] = [];
  for (const block of blocks) {
    const stacks = block.columns === 1 && isShort(block, minMinutes);
    const last = run.at(-1);
    if (stacks && last && block.startMinute < last.startMinute + minMinutes) {
      run.push(block);
      continue;
    }
    if (run.length > 1) runs.push(run);
    run = stacks ? [block] : [];
  }
  if (run.length > 1) runs.push(run);
  return runs;
}

/** The overflow of the clusters that need more lanes than fit, grouped by the time it covers. */
function overflowChips<T extends BlockEntry>(blocks: DayBlock<T>[], maxLanes: number): Chip<T>[] {
  const hidden = blocks.filter((b) => b.columns > maxLanes && b.column >= maxLanes - 1);
  const groups: { end: number; blocks: DayBlock<T>[] }[] = [];
  for (const block of hidden) {
    const group = groups.at(-1);
    if (group && block.startMinute < group.end) {
      group.blocks.push(block);
      group.end = Math.max(group.end, block.endMinute);
    } else groups.push({ end: block.endMinute, blocks: [block] });
  }
  return groups.map((g) => chip("more", g.blocks, maxLanes - 1, maxLanes));
}

function covered<T extends BlockEntry>(block: DayBlock<T>, earlier: DayBlock<T>[], minMinutes: number): number {
  const bottoms = earlier
    .filter((e) => isShort(e, minMinutes) && e.column / e.columns === block.column / block.columns)
    .map((e) => e.startMinute + minMinutes - block.startMinute);
  return Math.min(block.endMinute - block.startMinute, Math.max(0, ...bottoms));
}

/** The blocks to draw and the chips that stand for the rest. `blocks` is what `layoutDay` returned. */
export function arrangeDay<T extends BlockEntry>(blocks: DayBlock<T>[], { maxLanes, minMinutes }: Fit): Arrangement<T> {
  const lanes = Math.max(2, maxLanes);
  const short = shortRuns(blocks, minMinutes).map((run) => chip("short", run, 0, 1));
  const chips = [...short, ...overflowChips(blocks, lanes)];
  const inChip = new Set(chips.flatMap((c) => c.blocks));
  const shown = blocks.filter((b) => !inChip.has(b));
  const drawn = shown.map((b, i) => ({
    ...b,
    columns: Math.min(b.columns, lanes),
    coveredMinutes: covered(b, shown.slice(0, i), minMinutes),
  }));
  return { blocks: drawn, chips };
}
