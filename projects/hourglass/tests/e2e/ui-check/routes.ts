// A new screen can't skip the decision: every route has scenes, or is exempt with a reason.

/** `found` are the project's routes, `required` the ones that must have scenes. Returns every problem. */
export function routeProblems(found: string[], scenes: { path: string }[], exempt: Record<string, string>, required: string[] = []): string[] {
  const covered = new Set(scenes.map((s) => s.path.split("?")[0]));
  return [
    ...found.filter((r) => !covered.has(r) && !(r in exempt)).map((r) => `${r}: no scenes and no exemption`),
    ...Object.entries(exempt).flatMap(([r, why]) => (!found.includes(r) ? [`${r}: exempt, but there is no such route`] : why.trim() ? [] : [`${r}: exempt without a reason`])),
    ...required.flatMap((r) => (r in exempt ? [`${r}: can't be exempt`] : covered.has(r) ? [] : [`${r}: must have scenes`])),
  ];
}
