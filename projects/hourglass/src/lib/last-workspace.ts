// The text of the cookie that remembers each person's last workspace (CLK-400): `userId=workspaceId`, newest first.
import { z } from "zod";

const PEOPLE = 5;
const uuid = z.guid();
const isId = (value: string | null): value is string => uuid.safeParse(value).success;

/** The workspace remembered for `userId`, or null. The cookie is the browser's to edit: check membership before use. */
export function lastWorkspace(raw: string | undefined, userId: string): string | null {
  const id = new URLSearchParams(raw).get(userId);
  return isId(id) ? id : null;
}

/** `raw` with `userId`'s choice first. Holds five people, so a shared computer keeps one per person. */
export function withLastWorkspace(raw: string | undefined, userId: string, workspaceId: string): string {
  const others = [...new URLSearchParams(raw)].filter(([person, id]) => person !== userId && isId(id));
  return new URLSearchParams([[userId, workspaceId], ...others].slice(0, PEOPLE)).toString();
}
