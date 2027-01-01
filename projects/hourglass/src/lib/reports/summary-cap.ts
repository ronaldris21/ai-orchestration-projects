// A group of the Summary report names its largest descriptions and sums the others into one row (CLK-161): descriptions
// are free text, so a year of entries can hold tens of thousands. The other sub-groups are the workspace's own lists.

export const MAX_DESCRIPTION_ROWS = 50;

export const otherLabel = (entries: number) => `Other (${entries.toLocaleString("en-US")} ${entries === 1 ? "entry" : "entries"})`;

/** `folded` is how many entries the "Other" row holds; no other row has it. */
type Row = { key: string | null; folded?: number };

/** A description can be any text, so a real key never collides with the "no value" row or the "Other" row. */
export const rowKey = (row: Row) => (row.folded !== undefined ? "other" : row.key === null ? "none" : `key:${row.key}`);

/** "Other" comes after the named rows, whatever it adds up to. */
export const foldedLast = (a: Row, b: Row) => Number(a.folded !== undefined) - Number(b.folded !== undefined);
