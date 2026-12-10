/** A share of the total with one decimal, e.g. "42.3%". An empty total gives "0%". */
export function formatPercent(seconds: number, totalSeconds: number): string {
  if (totalSeconds <= 0) return "0%";
  const value = Math.round((seconds / totalSeconds) * 1000) / 10;
  return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}%`;
}
