// TEMPORARY STUB (CLK-5): stands in for CLK-3's session-backed context so the Clients page renders before CLK-3
// lands. Dropped when CLK-5 rebases onto t/CLK-3-auth-workspaces. Never merge this file.
import { eq } from "drizzle-orm";
import { getDb } from "@/db/client";
import { workspaces } from "@/db/schema";

export type Role = "owner" | "admin" | "member";

const DEV_WORKSPACE = "Demo workspace";

export async function getContext(): Promise<{ user: { id: string; name: string }; workspace: { id: string; name: string }; role: Role }> {
  const db = getDb();
  let [ws] = await db.select().from(workspaces).where(eq(workspaces.name, DEV_WORKSPACE)).limit(1);
  if (!ws) [ws] = await db.insert(workspaces).values({ name: DEV_WORKSPACE }).returning();
  if (!ws) throw new Error("could not create the dev workspace");
  const role = (process.env.CLK5_STUB_ROLE as Role | undefined) ?? "owner";
  return { user: { id: "stub-user", name: "Stub user" }, workspace: { id: ws.id, name: ws.name }, role };
}
