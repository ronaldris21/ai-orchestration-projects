export type PolicyCtx = {
  composeFile: string;
  project: string;
  services: ReadonlySet<string>;
  liveServices: ReadonlySet<string>;
  refs: ReadonlyMap<string, string>;
};

export function checkDocker(_argv: readonly string[], _ctx: PolicyCtx): string | null {
  throw new Error("not implemented");
}

export function namesProd(_argv: readonly string[]): boolean {
  throw new Error("not implemented");
}

export function mutatesWithoutService(_lines: readonly (readonly string[])[]): string[] {
  throw new Error("not implemented");
}
