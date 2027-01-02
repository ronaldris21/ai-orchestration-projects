import type { LegalRow, LegalSection, SiteLink } from "@/components/marketing/types";

// Every word of the privacy and terms pages, and the sentence about them under the sign-up button (CLK-451).
// A lawyer has not reviewed it. Say only what the code does today, and name the file that does it next to the sentence.
// A change to what the app keeps, shows or deletes changes this file in the same pull request.

/** What only the owner can decide. Null shows "Not set yet": never fill one in with a guess. */
export const LEGAL: { draft: boolean; updated: string; operator: string | null; contact: string | null; country: string | null; hosting: string | null; law: string | null } = {
  draft: true,
  updated: "January 1, 2027",
  operator: null,
  contact: null,
  country: null,
  hosting: null,
  law: null,
};
type Legal = typeof LEGAL;

export const LEGAL_LINKS: SiteLink[] = [
  { label: "Privacy", href: "/privacy" },
  { label: "Terms", href: "/terms" },
];

/** What both pages show around their own title and text. */
export const LEGAL_PAGE = {
  draft: LEGAL.draft ? "Draft. A lawyer has not reviewed this text yet." : null,
  updated: `Last updated ${LEGAL.updated}`,
  columns: { what: "What", why: "Why", kept: "How long" } satisfies LegalRow,
};

/** Links, not consent: nobody is asked to agree to a draft. */
export const SIGNUP_NOTICE = {
  lead: "How we handle your data:",
  and: "and",
  links: LEGAL_LINKS.map(({ label, href }) => ({ href, label: LEGAL.draft ? `${label} (draft)` : label })),
};

const NOT_SET = "Not set yet";
const set = (value: string | null) => value ?? NOT_SET;
const operator = (legal: Legal) => [`Run by: ${set(legal.operator)}`, `Contact address: ${set(legal.contact)}`, `Country: ${set(legal.country)}`];

// What is kept, and what for.
const KEPT: LegalRow[] = [
  {
    // src/db/schema/auth.ts (user); the time zone at sign-up: src/app/(auth)/signup/signup-form.tsx. What a deletion
    // leaves of the row, and the name it gives: emptied() in src/server/account-deletion.ts.
    what: "Your name, email address, time zone and display settings",
    why: "To run your account. The time zone starts as the one your browser reports when you sign up.",
    kept: "Until you delete your account. Then only a random id, its dates and placeholder values stay, under the name “Deleted person” and the id's first four characters, so that a team's reports still add up.",
  },
  {
    // src/db/schema/auth.ts (account.password), hashed by better-auth: src/server/auth.ts.
    what: "Your password",
    why: "To log you in. Only a hash of it is stored, never the password itself.",
    kept: "Until you delete your account. A new password replaces the old hash.",
  },
  {
    // src/db/schema/auth.ts (session); expiresIn: src/server/auth.ts; removal: src/server/sessions.ts and
    // src/app/(auth)/actions.ts, and src/server/account-deletion.ts. Nothing sweeps a login that has run out.
    what: "For each login: when it happened, and the network (IP) address and browser your connection reports",
    why: "To keep you logged in, and to end logins",
    kept: "Removed when you log out, change your password, log out your other devices or delete your account. A login stops working after 30 days without use, but its record is not removed on a schedule.",
  },
  {
    // src/db/schema/time-entries.ts, clients-projects.ts, tags.ts, billable-rates.ts, currency-changes.ts.
    // Only archived: src/server/tags.ts, src/server/clients.ts, src/server/projects.ts. History: src/server/rates.ts.
    // Workspaces: src/server/workspace-deletion.ts, src/server/account-deletion.ts, src/server/workspace-purge.ts.
    what: "What you record: workspace names, time entries and their descriptions, projects, clients, tags, billing rates and currency",
    why: "This is the service",
    kept: "Until someone deletes it. Tags, clients with projects, and projects with time on them can be archived but not deleted. A rate that is replaced or removed, and each change of currency, stays as history. The owner of a workspace can delete it. Nobody can open it then, and everything in it is removed 14 days later, unless the owner restores it before that. Deleting your account deletes the workspaces that only you are in, without that wait, and one you deleted before can no longer be restored. In other people's workspaces your time entries and their descriptions stay.",
  },
  {
    // UNDO_TOAST_MS: src/components/tracker/entry-toasts.tsx; UNDO_WINDOW_SECONDS: src/server/time-entries.ts;
    // the purge: src/server/tombstone-purge.ts.
    what: "A time entry you delete",
    why: "So that you can undo the delete",
    kept: "The Undo button shows for 6 seconds. A copy is kept for 60 seconds, then removed from the database within 5 minutes while the app is running. Earlier backup copies still hold it.",
  },
  {
    // INVITE_TTL_MS, revokeInvite and revokeInvitesFor: src/server/members.ts. By address: src/server/account-deletion.ts.
    what: "Email addresses that are invited to a workspace",
    why: "To let that person join",
    kept: "The link works for 7 days. Revoking a pending invite removes it. The records of accepted and expired invites stay until the invited person deletes their account or the workspace is deleted.",
  },
  {
    // src/db/schema/login-attempts.ts; the sweep runs only after a failed attempt: src/server/rate-limit.ts.
    what: "Failed logins, counted under a code made from the email address",
    why: "To slow down password guessing",
    kept: "Counted for 24 hours. The record is removed when a login fails after that.",
  },
  {
    // createSignupGuard, in memory: src/server/rate-limit.ts.
    what: "The email address used in a sign-up attempt",
    why: "To slow down abuse",
    kept: "Counted in the app's memory for 15 minutes",
  },
  {
    // src/lib/error-log.ts, src/server/csp-report.ts; rotation: infra/docker-compose.yml; docs/operations.md.
    what: "The app's logs of errors and of anything your browser reports it blocked",
    why: "To find and fix faults. An error line holds your user and workspace ids and technical details, and is built to leave out what you typed.",
    kept: "At most 50 MB. Older lines are dropped.",
  },
  {
    // Production's database, whose log has no limit until CLK-101's cutover creates its new container; CLK-101 changes
    // this sentence after its Phase 3. infra/docker-compose.yml; docs/operations.md, "Logs".
    what: "The database's own log",
    why: "To find faults. It can quote a value the database refused, such as a name that is already in use.",
    kept: "There is no fixed number of days, so old lines can stay for a long time.",
  },
  {
    // docs/operations.md, deploy step 3; backupsToPrune: scripts/lib/deploy/history.ts.
    what: "Backup copies of the whole database",
    why: "To restore the service if an update goes wrong",
    kept: "A copy is made before each update of the live service, and the 10 newest are kept. There is no fixed number of days, so deleted data can stay in a copy for a long time.",
  },
];

const SEEN_BY: string[] = [
  // listMembers and the Team page: src/server/members.ts, src/components/team/member-list.tsx.
  "Everyone in a workspace can see the names and email addresses of its members, and its projects, clients and tags.",
  // accessible(): src/server/time-entries.ts; src/server/reports.ts; src/server/rates.ts.
  "Owners and admins can see, change and delete the time every member records there, and set billing rates. A member sees only their own time.",
  // previewInvite: src/server/members.ts.
  "Anyone who has an invite link can see the name of the workspace and the address the invite is for.",
  // src/db/schema/index.ts: no column is hidden from whoever holds the database.
  "Whoever runs the service can read the database and its backup copies.",
];

const IN_THE_BROWSER: LegalRow[] = [
  // The cookie of src/server/auth.ts.
  { what: "Login cookie", why: "Keeps you logged in, also after you close the browser", kept: "30 days" },
  // CLK-400, rememberWorkspace: 400 days, five people, written on a switch, create or join; logout leaves it.
  {
    what: "Last-workspace cookie",
    why: "Opens the workspace you used last when you log in again. It holds your user id and that workspace's id, for up to five people who use this browser. Logging out or deleting your account does not remove it.",
    kept: "400 days after it was last set",
  },
  // src/lib/password-changed.ts, set in src/app/(app)/actions.ts.
  { what: "Password-changed cookie", why: "Shows a message once after you change your password", kept: "1 minute" },
  // src/lib/stop-intent.ts.
  { what: "Stop cookie", why: "Remembers that you stopped a timer while the stop is on its way", kept: "At most 5 minutes" },
  // src/lib/theme.ts, src/components/tracker/use-tracker-mode.ts, src/components/long-timer/dismissed.ts.
  { what: "Browser storage", why: "Your theme, your choice of timer or manual entry, and a long-timer notice you closed", kept: "Until you clear your browser's data" },
];

const TRACKING_AND_EMAIL: string[] = [
  // package.json has no such package; src/lib/csp.ts allows scripts from this site.
  "The pages load no advertising or analytics scripts, and no scripts from other companies' servers.",
  // No mail code under src/. The invite link: src/components/team/copy-link.tsx.
  "The app sends no email today. An invite is a link that the person who invites passes on.",
];

const CHOICES: string[] = [
  // src/app/(app)/profile/page.tsx; the email field is read-only in src/app/(app)/profile/profile-form.tsx.
  "In Profile you can change your name, time zone, display settings and password. You can't change your email address yet.",
  // src/server/export/my-entries-csv.ts; MAX_EXPORT_ENTRIES: src/lib/reports/csv.ts.
  "In Profile you can download the time entries you have stopped in the current workspace, as a CSV file of up to 50,000 entries. A very large history has to be downloaded in date ranges from Reports.",
  // src/app/account/delete/page.tsx; src/server/account-deletion.ts.
  "In Profile you can also delete your account. The page shows first which workspaces are deleted with it and where your time entries stay. While other people are in a workspace you own, you can't.",
];

export function privacySections(legal: Legal): LegalSection[] {
  // LEGAL, above.
  const ask = legal.contact === null ? "For anything else there is no contact address yet." : `For anything else, write to ${legal.contact}.`;
  return [
    { title: "Who runs the service", paragraphs: [...operator(legal), `Hosting: ${set(legal.hosting)}`] },
    { title: "What is kept about you", rows: KEPT },
    { title: "Who can see it", paragraphs: SEEN_BY },
    { title: "Cookies and storage in your browser", rows: IN_THE_BROWSER },
    { title: "Advertising, tracking and email", paragraphs: TRACKING_AND_EMAIL },
    { title: "What you can do", paragraphs: [...CHOICES, ask] },
  ];
}

export function termsSections(legal: Legal): LegalSection[] {
  return [
    {
      title: "The service",
      // docs/vision.md.
      paragraphs: ["Hourglass is a web app to track time, for you and your team, with timers, manual entries, clients, projects, tags and reports."],
    },
    {
      title: "Who runs it and which law applies",
      // LEGAL, above.
      paragraphs: [...operator(legal), `Law and courts for a dispute: ${set(legal.law)}`],
    },
    {
      title: "Price",
      // docs/vision.md: one plan, free.
      paragraphs: ["The service is free today and needs no card. That may change."],
    },
    {
      title: "Your data",
      paragraphs: ["What you record stays yours. These terms give whoever runs the service no ownership of it. The Privacy page says how it is handled."],
    },
    {
      title: "Workspaces",
      // src/server/roles.ts; accessible(): src/server/time-entries.ts.
      paragraphs: [
        "The person who creates a workspace owns it. The owner and admins decide who is in it, and can see, change and delete the time its members record.",
        "Ownership can't be passed to someone else yet.",
      ],
    },
    {
      title: "What you may not do",
      paragraphs: [
        "Do not use the service to break the law.",
        "Do not try to reach accounts or data that are not yours, or to get around its limits or security.",
        "Do not disrupt it, for example with floods of automated requests.",
        "Do not enter other people's personal details that you have no right to enter.",
      ],
    },
    {
      title: "No promise of uptime",
      paragraphs: [
        "The service is offered as it is, with no promise that it is always available, free of errors, or that nothing is ever lost. It may change or stop.",
        "Keep your own copy of what matters to you.",
      ],
    },
    {
      title: "How to stop",
      // memberChangeDenied: src/server/roles.ts (a member can't remove themselves). src/server/account-deletion.ts.
      paragraphs: [
        "You can stop using the service at any time.",
        "To leave a workspace, ask its owner or an admin to remove you. An admin can also leave from the Team page. The owner can't leave.",
        "The time you recorded stays in the workspace.",
        "You can delete your account from your profile. The workspaces that only you are in are deleted with it. While other people are in a workspace you own, you can't.",
      ],
    },
  ];
}

export const PRIVACY = privacySections(LEGAL);
export const TERMS = termsSections(LEGAL);
