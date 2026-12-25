// The report filters' state and its URL form (CLK-20), shared by every report. The server validates the state again.
import { MAX_DESCRIPTION_LENGTH } from "@/lib/text";

/** Chosen next to real ids for "no project", "no client" and "no tag". */
export const NONE = "none";
export const MAX_FILTER_IDS = 200;
export const MAX_FILTER_ID_LENGTH = 100;
export const ID_FILTERS = ["team", "client", "project", "tag"] as const;
export type IdFilter = (typeof ID_FILTERS)[number];

export type ReportFilterState = Record<IdFilter, string[]> & { billable: boolean | null; description: string };
export const NO_FILTERS: ReportFilterState = { team: [], client: [], project: [], tag: [], billable: null, description: "" };

export type FilterOption = { id: string; name: string; archived: boolean; detail?: string | null; color?: string };
/** What the caller may filter by. `team` is null for a caller who only ever sees their own time. */
export type ReportFilterOptions = Record<Exclude<IdFilter, "team">, FilterOption[]> & { team: FilterOption[] | null };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHORT = /^[\w-]{22}$/;

/** A uuid as its 16 bytes in base64url (22 characters). Any other id is already short and stays as it is. */
function shortId(id: string): string {
  if (!UUID.test(id)) return id;
  const bytes = id.replaceAll("-", "").match(/../g)!.map((h) => parseInt(h, 16));
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

function longId(value: string): string {
  if (!SHORT.test(value)) return value;
  const bytes = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
  const hex = Array.from(bytes, (c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

type RawParams = Record<string, string | string[] | undefined>;
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

function idList(value: string): string[] {
  const ids = value.split(",").filter((id) => id !== "" && id.length <= MAX_FILTER_ID_LENGTH);
  return [...new Set(ids.map(longId))].slice(0, MAX_FILTER_IDS);
}

export function parseReportFilters(raw: RawParams): ReportFilterState {
  const billable = first(raw.billable);
  return {
    team: idList(first(raw.team)),
    client: idList(first(raw.client)),
    project: idList(first(raw.project)),
    tag: idList(first(raw.tag)),
    billable: billable === "yes" ? true : billable === "no" ? false : null,
    // Postgres refuses a null byte in text.
    description: first(raw.description).replaceAll("\u0000", "").slice(0, MAX_DESCRIPTION_LENGTH),
  };
}

/** The filters as query parts, ids comma-separated. Unset filters add nothing, so an unfiltered URL stays as it was. */
export function reportFilterQuery(filters: ReportFilterState): string {
  const parts = ID_FILTERS.flatMap((key) => (filters[key].length ? [`${key}=${filters[key].map((id) => encodeURIComponent(shortId(id))).join(",")}`] : []));
  if (filters.billable !== null) parts.push(`billable=${filters.billable ? "yes" : "no"}`);
  if (filters.description) parts.push(new URLSearchParams({ description: filters.description }).toString());
  return parts.join("&");
}

export function isFiltered(filters: ReportFilterState): boolean {
  return ID_FILTERS.some((key) => filters[key].length > 0) || filters.billable !== null || filters.description !== "";
}

/** The filters without any id the caller isn't offered: another workspace's, a deleted one, or a member's `team`. */
export function knownFilters(filters: ReportFilterState, options: ReportFilterOptions): ReportFilterState {
  const known = (ids: string[], offered: FilterOption[], none: boolean) => {
    const allowed = new Set(offered.map((o) => o.id));
    return ids.filter((id) => allowed.has(id) || (none && id === NONE));
  };
  return {
    ...filters,
    team: known(filters.team, options.team ?? [], false),
    client: known(filters.client, options.client, true),
    project: known(filters.project, options.project, true),
    tag: known(filters.tag, options.tag, true),
  };
}

export const FILTER_LABELS: Record<IdFilter, string> = { team: "Team", client: "Client", project: "Project", tag: "Tag" };
export const NONE_LABELS: Record<Exclude<IdFilter, "team">, string> = { client: "(No client)", project: "(No project)", tag: "(No tag)" };

/** One filter that is on: what to call it, and the state with only it taken off. */
export type ActiveFilter = { key: string; label: string; without: ReportFilterState };

export function activeFilters(filters: ReportFilterState, options: ReportFilterOptions): ActiveFilter[] {
  const nameOf = (key: IdFilter, id: string) => (id === NONE && key !== "team" ? NONE_LABELS[key] : (options[key]?.find((o) => o.id === id)?.name ?? "Unknown"));
  const on: ActiveFilter[] = ID_FILTERS.flatMap((key) =>
    filters[key].map((id) => ({ key: `${key}:${id}`, label: `${FILTER_LABELS[key]}: ${nameOf(key, id)}`, without: { ...filters, [key]: filters[key].filter((other) => other !== id) } })),
  );
  if (filters.billable !== null) on.push({ key: "billable", label: filters.billable ? "Billable only" : "Non-billable only", without: { ...filters, billable: null } });
  if (filters.description) on.push({ key: "description", label: `Description: ${filters.description}`, without: { ...filters, description: "" } });
  return on;
}
