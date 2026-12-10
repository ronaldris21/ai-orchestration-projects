/** A share of the total with one decimal, e.g. "42.3%" or "20.0%", so a column of shares lines up. An empty total gives "0.0%". */
export function formatPercent(seconds: number, totalSeconds: number): string {
  if (totalSeconds <= 0) return "0.0%";
  return `${(Math.round((seconds / totalSeconds) * 1000) / 10).toFixed(1)}%`;
}
