import type { TestProject } from "vitest/node";
import { createMigratedThrowawayDb } from "../../scripts/lib/db";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
    databaseName: string;
    /** The same database as the run's restricted app role. */
    appDatabaseUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const db = await createMigratedThrowawayDb("ci");
  project.provide("databaseUrl", db.url);
  project.provide("databaseName", db.name);
  project.provide("appDatabaseUrl", db.appUrl);
  return async () => {
    await db.drop();
  };
}
