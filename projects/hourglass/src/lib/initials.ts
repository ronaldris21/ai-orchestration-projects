// A fixed locale: the server and the browser must cut alike, or React reports a hydration error. Firefox before 125 has
// no Intl.Segmenter and cuts by code point, so there a flag or a joined emoji can still differ from the server.
const segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("en", { granularity: "grapheme" }) : undefined;

/** The first character as a reader sees it, so an emoji or a flag stays whole. */
const firstGrapheme = (word: string) => (segmenter ? segmenter.segment(word)[Symbol.iterator]().next().value?.segment : Array.from(word)[0]) ?? "";

/** "Ana María Ruiz" → "AR"; one word → its first letter. */
export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return (firstGrapheme(parts[0] ?? "") + (parts.length > 1 ? firstGrapheme(parts.at(-1) ?? "") : "")).toUpperCase() || "?";
}
