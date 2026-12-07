import type { WorkPattern } from "./types";

export const DEFAULT_PATTERN: WorkPattern = {
  workdays: [1, 2, 3, 4, 5],
  startHour: 9,
  endHour: 18,
  lunchHour: 12.25,
  entriesPerDay: [3, 8],
  fill: [0.7, 0.95],
  timerShare: 0.4,
};

export const DEFAULT_GENERIC_DESCRIPTIONS: readonly string[] = [
  "Email and admin",
  "Planning",
  "Team sync",
  "Internal meeting",
  "Research",
  "Inbox cleanup",
];
