import type { TestProject } from "vitest/node";
import { createMigratedThrowawayDb } from "../../scripts/lib/db";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
    databaseName: string;
  }
}

export default async function setup(project: TestProject) {
  const db = await createMigratedThrowawayDb("ci");
  project.provide("databaseUrl", db.url);
  project.provide("databaseName", db.name);
  return async () => {
    await db.drop();
  };
}
