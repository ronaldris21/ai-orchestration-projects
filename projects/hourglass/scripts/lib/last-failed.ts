// CLK-403: `pnpm test:e2e --last-failed`. Stub with today's behaviour, so that the test is red first.
export function lastFailedRefusal(_root: string, _args: string[]): string | null {
  return null;
}

export function runKeepingList(_root: string, _args: string[], playwright: (env: Record<string, string>) => number): number {
  return playwright({});
}
