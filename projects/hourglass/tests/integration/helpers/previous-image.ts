/**
 * The image the stand-in deploy starts from: that of the newest earlier commit in HEAD's own history, or "" if none has
 * one. Every worktree shares one Docker image cache, so the newest image can be another branch's and expect migrations
 * this checkout doesn't have. `history` is `git rev-list HEAD`, HEAD first.
 */
export function previousImage(tags: ReadonlySet<string>, history: readonly string[]): string {
  return history.slice(1).map((sha) => sha.slice(0, 12)).find((tag) => tags.has(tag)) ?? "";
}
