import "server-only";
// What this product keeps in a workspace, for the base's "Delete workspace" (src/server/workspace-deletion.ts): what
// to count in its question, and what to end at once. Another product writes its own two functions.
export { endWork, heldIn } from "@/server/workspace-contents";
