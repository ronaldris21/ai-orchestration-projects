/** The message for a refused attempt: seconds up to two minutes, whole minutes after that. */
export function tooMany(what: "failed attempts" | "sign-up attempts", retryAfter: number): string {
  const seconds = Math.max(1, retryAfter);
  if (seconds < 120) return `Too many ${what}. Try again in ${seconds} second${seconds === 1 ? "" : "s"}.`;
  return `Too many ${what}. Try again in ${Math.ceil(seconds / 60)} minutes.`;
}
