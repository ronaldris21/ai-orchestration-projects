/**
 * Spec format (input) and generated rows (output) of the seed generator. Pure data, no DB.
 * `customers.ts` reuses these types for the customer workspaces.
 *
 * Rows use the property names of the Drizzle tables (`startedAt` for column `started_at`), so the DB writer can
 * insert them as they are. Ids are generated here (deterministically) so rows can reference each other.
 */

/** 0 = Sunday … 6 = Saturday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type WorkspaceRole = "owner" | "admin" | "member";

export type WorkPattern = {
  workdays: readonly Weekday[];
  /** Typical first start, hours in the member's local time (9 = 09:00; 8.5 = 08:30). Jittered ±15–30 min a day. */
  startHour: number;
  /** Typical end of the working day. */
  endHour: number;
  /** Typical start of the lunch gap. */
  lunchHour: number;
  /** Entries per workday, inclusive. Spec rule: 3–8 (evening and midnight entries count). */
  entriesPerDay: readonly [number, number];
  /** Share of the working span that is actually tracked, as [min, max]; the rest is idle gaps. */
  fill: readonly [number, number];
  /** Share of entries that carry second precision (timer) instead of whole minutes (manual). */
  timerShare: number;
  /** Some days include an evening session after the working day. */
  evening?: { probability: number; startHour: number; minutes: readonly [number, number] };
  /** Blocks of 1–3 consecutive missing workdays. Default: one per 5 weeks, at least one. */
  vacationBlocks?: number;
  /** Entries that start late in the evening and end after local midnight. Default: one per 4 weeks, at least one. */
  midnightEntries?: number;
  /** Work a short day on the last day of history even if it is not a workday (keeps "Yesterday" populated). */
  alwaysWorkLastDay?: boolean;
};

export type TravelSpec = {
  /** The member works from `timeZone` for `days` calendar days, starting this many days before today. */
  startDaysAgo: number;
  days: number;
  timeZone: string;
};

/**
 * An hourly rate in minor units of USD, the seeded workspaces' currency; null = no rate. It starts at midnight in the
 * owner's zone `weeksAgo` weeks before the last day of history, or from the beginning without it.
 */
export type RateSpec = { minor: number | null; weeksAgo?: number };

export type MemberSpec = {
  /** Stable key within the workspace (used for the ids' random stream). */
  key: string;
  name: string;
  /** Unique across the whole seed. */
  email: string;
  role: WorkspaceRole;
  /** IANA zone the member lives in (`user.timezone`). */
  timeZone: string;
  /** False for people who only exist as names on timesheets. The DB writer gives them an unusable password. */
  hasLogin?: boolean;
  /** Which secret the login's password comes from. Default: the shared persona password. */
  passwordKey?: "smoke";
  pattern?: Partial<WorkPattern>;
  /** Projects this member works on; default: all of the workspace's. */
  projectKeys?: readonly string[];
  travel?: readonly TravelSpec[];
  rates?: readonly RateSpec[];
};

export type ClientSpec = { key: string; name: string };

export type ProjectSpec = {
  key: string;
  name: string;
  /** Null = no client. */
  clientKey: string | null;
  /** Lowercase `#rrggbb`. */
  color: string;
  billableByDefault: boolean;
  /** Entry descriptions for this project. */
  descriptions: readonly string[];
  /** Relative share of the time spent on it. Default 1. */
  weight?: number;
  rates?: readonly RateSpec[];
};

export type TagSpec = { key: string; name: string; weight?: number };

export type WorkspaceSpec = {
  /** Stable slug; keys idempotent seeding and the random streams. */
  key: string;
  name: string;
  members: readonly MemberSpec[];
  clients: readonly ClientSpec[];
  projects: readonly ProjectSpec[];
  tags: readonly TagSpec[];
  /** Weeks of history, ending yesterday. 0 = no entries. */
  weeks: number;
  /** Descriptions for entries without a project. */
  genericDescriptions?: readonly string[];
  /** Share of entries with a project. Default 0.85. */
  projectShare?: number;
  /** Share of entries with one or two tags. Default 0.6. */
  taggedShare?: number;
  /** Share of project entries whose billable flag differs from the project default. Default 0.1. */
  billableExceptionShare?: number;
  /** The workspace's own rates. */
  rates?: readonly RateSpec[];
};

export type GenerateOptions = {
  /** Same seed and `now`, same rows. */
  seed: string;
  /** Injected clock. History ends at the start of the member's local "today". */
  now: Date;
  /**
   * Feeds the ids of everything but the workspace and its users (clients, projects, tags, entries). The default `""`
   * gives the same ids every time, for pure tests; the DB writer passes a fresh random value per workspace.
   */
  rowIdSeed?: string;
};

// ---- rows ----

export type UserRow = { id: string; name: string; email: string; timezone: string; createdAt: Date; hasLogin: boolean };
export type WorkspaceRow = { id: string; name: string; createdAt: Date };
export type MemberRow = { workspaceId: string; userId: string; role: WorkspaceRole; createdAt: Date };
export type ClientRow = { id: string; workspaceId: string; name: string; createdAt: Date };
export type ProjectRow = {
  id: string;
  workspaceId: string;
  clientId: string | null;
  name: string;
  color: string;
  billableByDefault: boolean;
  createdAt: Date;
};
export type TagRow = { id: string; workspaceId: string; name: string; createdAt: Date };
export type EntryRow = {
  id: string;
  workspaceId: string;
  userId: string;
  projectId: string | null;
  description: string;
  startedAt: Date;
  endedAt: Date;
  /** Always `endedAt - startedAt` in whole seconds. */
  durationSeconds: number;
  billable: boolean;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
};
export type EntryTagRow = { workspaceId: string; entryId: string; tagId: string };
/** A project's rate, a person's, or with both null the workspace's. */
export type RateRow = {
  workspaceId: string;
  projectId: string | null;
  userId: string | null;
  currency: string;
  rateMinor: number | null;
  effectiveFrom: Date;
  createdBy: string;
  createdAt: Date;
};

export type GeneratedWorkspace = {
  /** The spec's key, for idempotent lookups. */
  key: string;
  workspace: WorkspaceRow;
  users: UserRow[];
  members: MemberRow[];
  clients: ClientRow[];
  projects: ProjectRow[];
  tags: TagRow[];
  /** Ordered by start time, then user. No running timers. */
  entries: EntryRow[];
  entryTags: EntryTagRow[];
  rates: RateRow[];
};
