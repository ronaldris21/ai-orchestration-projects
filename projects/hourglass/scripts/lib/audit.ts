// The rules of the `audit` CI stage (CLK-249): what fails the stage, and whether the registry answered at all. Anything
// that can't be read is a problem, never a pass. Triage: docs/operations.md.
import { z } from "zod";

/** How far out an allow entry may expire. A critical has no entry at all: it needs the owner. */
const MAX_ALLOW_DAYS = { moderate: 90, high: 14 };

const severity = z.enum(["info", "low", "moderate", "high", "critical"]);
const reportSchema = z.object({
  advisories: z.record(
    z.string(),
    z.object({
      github_advisory_id: z.string(),
      module_name: z.string(),
      severity,
      // `dev` is false when any path to this version is in the runtime tree, the one `pnpm audit --prod` walks.
      findings: z.array(z.object({ version: z.string(), dev: z.boolean() })).min(1),
    }),
  ),
  metadata: z.object({ vulnerabilities: z.record(severity, z.number()), totalDependencies: z.number().positive() }),
});

const registryError = z.object({ error: z.object({ code: z.string(), message: z.string() }) });

const allowSchema = z.array(
  z.strictObject({
    ghsa: z.string().regex(/^GHSA(-[0-9a-z]{4}){3}$/),
    package: z.string().min(1),
    reason: z.string().trim().min(1),
    ticket: z.string().regex(/^CLK-\d+$/),
    expires: z.iso.date(),
  }),
);

type Allow = z.infer<typeof allowSchema>;
type Advisory = z.infer<typeof reportSchema>["advisories"][string];

function json(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

const day = (date: Date) => date.toISOString().slice(0, 10);
const daysFrom = (now: Date, days: number) => day(new Date(now.getTime() + days * 86_400_000));

function readAllowList(text: string, now: Date): { allow: Allow; problems: string[] } {
  const parsed = allowSchema.safeParse(json(text));
  if (!parsed.success) return { allow: [], problems: [`audit-allow.json is invalid:\n${z.prettifyError(parsed.error)}`] };
  const today = day(now);
  const latest = daysFrom(now, MAX_ALLOW_DAYS.moderate);
  const problems = parsed.data.flatMap((e) => {
    const name = `audit-allow.json: ${e.ghsa} (${e.package}, ${e.ticket})`;
    if (e.expires < today) return [`${name} expired on ${e.expires}: fix it, or renew it with a new reason`];
    if (e.expires > latest) return [`${name} expires on ${e.expires}, more than ${MAX_ALLOW_DAYS.moderate} days out`];
    return [];
  });
  return { allow: parsed.data, problems };
}

function judge(a: Advisory, allow: Allow, now: Date): { blocks: boolean; line: string } {
  const runtime = a.findings.some((f) => !f.dev);
  const versions = [...new Set(a.findings.map((f) => `${a.module_name}@${f.version}`))].join(", ");
  const line = `${a.severity} ${versions} (${runtime ? "runtime" : "dev-only"}) https://github.com/advisories/${a.github_advisory_id}`;
  if (a.severity === "critical") return { blocks: true, line: `${line} can't be allowed: it needs the owner` };
  const high = a.severity === "high";
  if (!high && !(runtime && a.severity === "moderate")) return { blocks: false, line };
  const entry = allow.find((e) => e.ghsa === a.github_advisory_id && e.package === a.module_name);
  if (!entry) return { blocks: true, line };
  if (high && entry.expires > daysFrom(now, MAX_ALLOW_DAYS.high))
    return { blocks: true, line: `${line} allow entry expires on ${entry.expires}: a high may be at most ${MAX_ALLOW_DAYS.high} days out` };
  return { blocks: false, line: `${line} allowed until ${entry.expires} (${entry.ticket}): ${entry.reason}` };
}

/** `problems` fail the stage; `notes` are advisories it reports and lets through. */
export function auditProblems(reportText: string, allowText: string, now: Date): { problems: string[]; notes: string[] } {
  const { allow, problems } = readAllowList(allowText, now);
  const raw = json(reportText);
  const report = reportSchema.safeParse(raw);
  if (!report.success) {
    const failed = registryError.safeParse(raw);
    const why = failed.success ? `${failed.data.error.code}: ${failed.data.error.message}` : `no readable report: ${JSON.stringify(reportText.slice(0, 300))}`;
    return { problems: [...problems, `pnpm audit failed, so nothing was checked. ${why}`], notes: [] };
  }
  const judged = Object.values(report.data.advisories).map((a) => judge(a, allow, now));
  return {
    problems: [...problems, ...judged.filter((j) => j.blocks).map((j) => j.line)],
    notes: judged.filter((j) => !j.blocks).map((j) => j.line),
  };
}

/** A version with advisories that will never be withdrawn. A clean reply is `{}`, so only this shows the registry answers. */
export const CONTROL = { minimist: ["0.0.8"] };

const controlReply = z.object({ minimist: z.array(z.object({ url: z.string(), severity })).min(1) });

export function controlProblems(status: number, reply: string): string[] {
  if (status === 200 && controlReply.safeParse(json(reply)).success) return [];
  const got = `${status ? `HTTP ${status}` : "no HTTP answer"}, ${JSON.stringify(reply.slice(0, 200))}`;
  return [`the registry did not name the known advisory of minimist@0.0.8, so its clean answer is no answer and nothing was checked. Got ${got}`];
}
