import "server-only";
// One page of a list (CLK-389): the count, the page clamped to what exists, and its rows, all from one snapshot.
import { sql, type Column, type SQL } from "drizzle-orm";
import type { Tx } from "./entry-refs";
import type { Db } from "./workspaces";

export const PAGE_SIZE = 50;

export type Page<T> = { rows: T[]; count: number; page: number; pageCount: number; pageSize: number };

/** A name as lists order it: the database's own collation puts "Éclair" after "Zebra". */
export const sortName = (column: Column): SQL => sql`lower(${column}) collate "en-x-icu"`;

/**
 * The page asked for, or the nearest one that exists. `rows` must order by something that ends in a unique column,
 * or a row can repeat or go missing between two pages.
 */
export function readPage<T>(
  db: Db,
  asked: number,
  read: { count: (tx: Tx) => Promise<number>; rows: (tx: Tx, window: { limit: number; offset: number }) => Promise<T[]> },
): Promise<Page<T>> {
  return db.transaction(
    async (tx) => {
      const count = await read.count(tx);
      const pageCount = Math.max(1, Math.ceil(count / PAGE_SIZE));
      const page = Math.min(Math.max(1, Math.trunc(asked) || 1), pageCount);
      const rows = await read.rows(tx, { limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
      return { rows, count, page, pageCount, pageSize: PAGE_SIZE };
    },
    { isolationLevel: "repeatable read", accessMode: "read only" },
  );
}
