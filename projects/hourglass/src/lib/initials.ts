// A fixed locale: the server and the browser must cut alike, or React reports a hydration error.
const segmenter = new Intl.Segmenter("en", { granularity: "grapheme" });

/** The first character as a reader sees it, so an emoji or a flag stays whole. */
const firstGrapheme = (word: string) => segmenter.segment(word)[Symbol.iterator]().next().value?.segment ?? "";

/** "Ana María Ruiz" → "AR"; one word → its first letter. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (firstGrapheme(parts[0] ?? "") + (parts.length > 1 ? firstGrapheme(parts.at(-1) ?? "") : "")).toUpperCase() || "?";
}
