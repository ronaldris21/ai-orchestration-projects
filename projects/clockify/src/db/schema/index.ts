// Every table lives in one file under src/db/schema/, owned by the ticket named in docs/schema-contract.md.
// This file re-exports them all; drizzle-kit and the db client read the schema from here.
export * from "./app-meta";
export * from "./auth";
export * from "./workspaces";
export * from "./clients-projects";
