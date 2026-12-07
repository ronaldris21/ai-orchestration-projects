---
paths: ["projects/hourglass/src/server/**", "projects/hourglass/src/app/**/actions.ts", "projects/hourglass/src/app/**/route.ts"]
---
# Server code (Hourglass)
- Take the workspace and user from the session (`src/server/context`), never from input. Filter every customer-data query by `workspace_id` (the pre-session platform tables listed in `EXEMPT` in `tests/integration/schema-workspace-id.test.ts`, such as `login_attempts`, have none). Add an integration test where another workspace's row is invisible.
- Parse every input with a schema before using it. Bound strings, arrays and numbers (max length, count and range), as CLK-49 requires.
- Return errors that reveal nothing: no stack traces, SQL or other users' existence. Log the detail on the server through `maskSecrets`.
- Check authorization in the action itself. The UI hiding a button is not access control.
