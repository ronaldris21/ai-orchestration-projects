// A throwaway git repo with real drizzle-kit migrations, for testing scripts/lib/migrations.ts.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git, readJournal } from "../../../scripts/lib/migrations";
import { PROJECT_ROOT } from "../../../scripts/lib/env";

const DRIZZLE_KIT = join(PROJECT_ROOT, "node_modules", ".bin", "drizzle-kit");

export type DrizzleRepo = {
  root: string;
  writeSchema: (tables: string[]) => void;
  generate: (name: string) => void;
  commit: (message: string) => void;
  git: (...args: string[]) => string;
  tags: () => string[];
  remove: () => void;
};

export function createDrizzleRepo(prefix: string): DrizzleRepo {
  const root = mkdtempSync(join(tmpdir(), `${prefix}-`));
  const run = (...args: string[]) => git(root, args);
  run("init", "-q", "-b", "main");
  run("config", "user.email", "test@example.test");
  run("config", "user.name", "test");
  symlinkSync(join(PROJECT_ROOT, "node_modules"), join(root, "node_modules"));
  writeFileSync(join(root, ".gitignore"), "node_modules\n");
  writeFileSync(
    join(root, "drizzle.config.ts"),
    `import { defineConfig } from "drizzle-kit";\nexport default defineConfig({ dialect: "postgresql", schema: "./schema.ts", out: "./drizzle" });\n`,
  );
  return {
    root,
    git: run,
    writeSchema(tables) {
      const defs = tables.map((t) => `export const ${t} = pgTable("${t}", { id: text("id").primaryKey() });\n`).join("");
      writeFileSync(join(root, "schema.ts"), `import { pgTable, text } from "drizzle-orm/pg-core";\n${defs}`);
    },
    generate(name) {
      const r = spawnSync(DRIZZLE_KIT, ["generate", "--name", name], { cwd: root, encoding: "utf8" });
      if (r.status !== 0) throw new Error(`drizzle-kit generate failed: ${r.stdout}${r.stderr}`);
    },
    commit(message) {
      run("add", "-A");
      run("commit", "-q", "-m", message);
    },
    tags: () => readJournal(root).entries.map((e) => e.tag),
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}
