/** How long until a visit renews the session. 0 = due now. Renewal is due `updateAge` after the last one. Lifetimes in seconds. */
export function renewInMs(expiresAt: Date, lifetimes: { expiresIn: number; updateAge: number }, now: Date): number {
  const lastRenewal = expiresAt.getTime() - lifetimes.expiresIn * 1000;
  return Math.max(0, lastRenewal + lifetimes.updateAge * 1000 - now.getTime());
}
