import type { Rng } from "./rng";
import type { WorkPattern } from "./types";

const MIN_ENTRY_MINUTES = 10;

/** A slot in minutes after the local midnight of its day. `endMin` may exceed 1440 (crosses midnight). */
export type Slot = { startMin: number; endMin: number };

const round5 = (n: number): number => Math.max(MIN_ENTRY_MINUTES, Math.round(n / 5) * 5);

/** Places up to `k` back-to-back entries inside [from, to), leaving some idle time (`fill` = tracked share). */
function fillSegment(r: Rng, span: { from: number; to: number }, k: number, fill: number): Slot[] {
  const { from, to } = span;
  const length = to - from;
  const count = Math.max(1, Math.min(k, Math.floor(length / MIN_ENTRY_MINUTES)));
  const gaps = Array.from({ length: count - 1 }, () => r.int(0, 10));
  const gapTotal = gaps.reduce((a, b) => a + b, 0);
  const usable = Math.max(0, (length - gapTotal) * fill);
  const idle = Math.max(0, length - gapTotal - usable);
  const weights = Array.from({ length: count }, () => 0.5 + r.next());
  const weightSum = weights.reduce((a, b) => a + b, 0);
  let cursor = from + Math.floor(idle * r.next() * 0.5);
  const slots: Slot[] = [];
  for (let i = 0; i < count; i++) {
    const wanted = round5((usable * weights[i]) / weightSum);
    const end = Math.min(to, cursor + wanted);
    if (end - cursor < 5) break;
    slots.push({ startMin: cursor, endMin: end });
    cursor = end + (gaps[i] ?? 0);
  }
  return slots;
}

export type DayKind = { offDay: boolean; midnight: boolean };

export function layoutDay(r: Rng, base: WorkPattern, kind: DayKind): Slot[] {
  const p: WorkPattern = kind.offDay
    ? { ...base, startHour: 10, endHour: 15, lunchHour: 12.5, entriesPerDay: [3, 4], evening: undefined }
    : base;
  const [minN, maxN] = p.entriesPerDay;
  const eveningCount = !kind.midnight && p.evening && r.chance(p.evening.probability) ? r.int(1, 2) : 0;
  const extras = eveningCount + (kind.midnight ? 1 : 0);
  const total = r.int(minN, maxN);
  const mainN = Math.max(2, Math.min(total - extras, maxN - extras));

  const startMin = Math.round(p.startHour * 60) + r.int(-15, 30);
  const endMin = Math.round(p.endHour * 60) + r.int(-45, 45);
  const lunchStart = Math.round(p.lunchHour * 60) + r.int(-20, 30);
  const lunchEnd = lunchStart + r.int(30, 60);
  const morningLength = lunchStart - startMin;
  const afternoonLength = endMin - lunchEnd;
  const morningN = Math.max(1, Math.min(mainN - 1, Math.round((mainN * morningLength) / (morningLength + afternoonLength))));
  const fill = p.fill[0] + r.next() * (p.fill[1] - p.fill[0]);

  const slots = [
    ...fillSegment(r, { from: startMin, to: lunchStart }, morningN, fill),
    ...fillSegment(r, { from: lunchEnd, to: endMin }, mainN - morningN, fill),
  ];

  if (eveningCount > 0 && p.evening) {
    const from = Math.round(p.evening.startHour * 60) + r.int(0, 30);
    const minutes = r.int(p.evening.minutes[0], p.evening.minutes[1]);
    slots.push(...fillSegment(r, { from, to: from + minutes + 10 * (eveningCount - 1) }, eveningCount, 1));
  }
  if (kind.midnight) {
    const from = r.int(22 * 60 + 15, 23 * 60 + 45);
    slots.push({ startMin: from, endMin: 24 * 60 + r.int(10, 120) });
  }
  return slots;
}
