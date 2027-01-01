import "server-only";
// The search of a list, by a name or another text column.
import { ilike, sql, type Column, type SQL } from "drizzle-orm";
import { line } from "@/lib/input";
import { escapeLike, NAME_MAX_LENGTH } from "@/lib/names";

/**
 * The list search: values containing `q`. Text no value can hold (over `max` characters, a control character) matches
 * no row. `max` is for columns that are not names.
 */
export function nameContains(column: Column, q: string, max = NAME_MAX_LENGTH): SQL {
  return line(max).safeParse(q).success ? ilike(column, `%${escapeLike(q)}%`) : sql`false`;
}
