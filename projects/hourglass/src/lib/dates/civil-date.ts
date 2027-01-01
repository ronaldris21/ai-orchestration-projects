import { addDays } from "./zone";

const MIN_YEAR = 2000;
const MAX_YEAR = 2100;

export function isCivilDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const year = Number(value.slice(0, 4));
  return year >= MIN_YEAR && year <= MAX_YEAR && addDays(value, 0) === value;
}
