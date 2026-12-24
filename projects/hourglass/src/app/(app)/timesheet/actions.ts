"use server";

import { revalidatePath } from "next/cache";
import { toConcernsWire, type Confirmable } from "@/app/(app)/tracker/concerns-wire";
import { failure } from "@/app/(app)/tracker/timer-types";
import { saveTimesheetCell } from "@/server/timesheet";

/** What a cell edit sends: the day, its row's project, the typed value, what the cell held, and a teammate's id on their week. */
export type CellEdit = { date: string; projectId: string | null; memberId?: string; value: string; seen: { ids: string[]; seconds: number }; confirmed?: boolean };

/** A public endpoint: saveTimesheetCell parses the input, takes the caller from the session and decides whose week they may write. */
export async function saveCellAction(edit: CellEdit): Promise<Confirmable<{ undoToken: string | null }>> {
  const r = await saveTimesheetCell(edit);
  if (!r.ok && r.code === "confirm") return { ok: false, code: "confirm", error: r.error, concerns: toConcernsWire(r.concerns) };
  // A conflict or a missing entry means the grid is out of date, so it is read again like after a save.
  if (r.ok || r.code === "conflict" || r.code === "not_found") {
    revalidatePath("/timesheet");
    revalidatePath("/tracker");
  }
  return r.ok ? r : failure(r);
}
