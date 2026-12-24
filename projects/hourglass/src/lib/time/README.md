# `src/lib/time`

Pure time and duration helpers (CLK-6). No DB, no React, never the server's local time zone: every
function that needs a zone takes an IANA `timeZone` (the user's `user.timezone`). Built on `date-fns-tz`.

Import from the barrel: `import { parseDuration, groupEntriesByWeekAndDay } from "@/lib/time"`.

Conventions: durations are **integer seconds**; instants are `Date` (UTC); a civil date is a
`"YYYY-MM-DD"` string; ranges are half-open `[start, end)`; `weekStartsOn` is `0` (Sunday) … `6`, so `1` is Monday.

## Durations (`duration.ts`)

| function | notes |
|---|---|
| `parseDuration(text)` → `{ ok: true, seconds } \| { ok: false, error, message }` | `error` is `empty \| negative \| invalid \| too_large` |
| `formatDuration(seconds, "full" \| "compact" \| "decimal")` | `1:30:05` · `1:30` (nearest minute, half up) · `1.50`. Hours never wrap at 24 |
| `sumDurations(seconds[])` | exact integer sum; sum first, format last |

`parseDuration` accepts `1:30`, `1:30:15`, `1h30m`, `1h 30m`, `90m`, `45s`, `1.5` and `1,5` (hours), and bare integers
Clockify-style: 1–2 digits are hours (`2` = 2h), 3–4 digits are h:mm (`130` = 1:30, `1230` = 12:30).
Minutes or seconds of 60+ in clock form, five-digit integers, negatives, empty input and anything over 999h are errors.

## Manual entry (`manual-entry.ts`, CLK-10)

| function | notes |
|---|---|
| `parseClock(text)` | `9`, `09:00`, `900` → minutes since midnight, else `null` |
| `editManualField(fields, "start" \| "end" \| "duration", value, day?)` | on `day` (`{ date, timeZone }`), start/end set the real elapsed duration (an end not after the start is the next day, which Add confirms first; equal is zero), a duration sets the end. An unparsable field changes nothing else |
| `endDayOffset(fields)` | the `+1` shown next to an end past midnight |
| `planManualSubmit({ fields, edited, date, timeZone, overnightConfirmed })` | what Add does (CLK-152): `{ kind: "error" }`, `{ kind: "confirm-overnight", seconds }` for an end earlier than the start on the clock fields (until confirmed; a typed duration is never asked about), or `{ kind: "save", startAt, endAt }` |
| `manualEntryRange(fields, date, tz, { edited, clockText })` | `{ ok, startAt, endAt }`: a typed duration (the default) is exact from the start; typed clocks are both stored as typed. Else `{ ok: false, error, field? }` |

## Typed wall times (`wall-time.ts`, CLK-321)

Every clock time a user types is resolved here, never with `fromZonedTime`.

| function | notes |
|---|---|
| `wallInstants(date, "HH:mm[:ss]", tz)` | the instants the zone reads that: one, two (a doubled hour, earlier first), or none (skipped) |
| `missingTime(date, clock, tz, clockText?)` | the message for a skipped time |
| `occurrenceNotes(instants, tz, clockText?)` | the "happens twice" lines a form shows before saving |

A start takes the first occurrence; an end takes the first one after the start. A time the user did not change keeps its
exact instant. A skipped time is refused.

## The manual bar's state (`manual-draft.ts`, CLK-220)

`newManualDraft(clock, zero, keptDate?)`, `editManualDraft(draft, { field, value }, clock)`,
`manualDraftDayOffset(draft, tz)` and `planManualDraft(draft, { timeZone, overnightConfirmed })`; `clock` is `{ now, timeZone }`.

| the user set | what follows |
|---|---|
| duration only | ends now; start (and the date, past midnight) counted back from it |
| start, duration | end = start + duration |
| end, duration | start = end - duration |
| start, end | duration = end - start |

A start or end the user set, and a date other than today, are never overwritten. A picked date is the day the entry
starts. A range counted back from its end is saved as instants, so DST days keep the exact length, and it is never asked
about as overnight.

## Overlap and future start (`overlap.ts`, CLK-184)

| function | notes |
|---|---|
| `spansOverlap(a, b)` | half-open: entries that only touch share no time |
| `summarizeOverlap(range, others)` | `{ count, from, to }` over the entries that overlap `range` (earliest start, latest end), else `null` |
| `startsInFuture(start, now)` | true only for a start after `now` |
| `describeConcerns({ future, overlap }, span)` | the lines the manual-entry question shows: "This entry is in the future", "Overlaps 3 entries" and each entry's range, worded by `span` (`Formatter.span` from `@/lib/format`) |

The server runs the check (`src/server/entry-overlap.ts`, from `createEntry`); the browser only words the answer.

## Days, weeks, ranges (`zone.ts`)

| function | returns |
|---|---|
| `localDate(instant, tz)` | the local civil date |
| `startOfLocalDay(date, tz)` | first instant of a civil date (handles zones with no local midnight) |
| `dayRange(instant, tz)` | `{ start, end }` of the local day. 23h / 25h on DST days |
| `weekRange(instant, { timeZone, weekStartsOn })` | `{ start, end }` of the local week |
| `rangePreset(name, { now, timeZone, weekStartsOn })` | `today`, `yesterday`, `thisWeek`, `lastWeek`, `thisMonth`, `lastMonth`, `thisYear`, `last30Days` (30 local days, today included) |
| `localClock(instant, tz)`, `localDateTime(instant, tz)` | the values of time and `datetime-local` inputs. Text for the screen comes from `@/lib/format` |
| `addDays(date, n)`, `startOfWeekDate(date, weekStartsOn)` | civil-date arithmetic |
| `DEFAULT_WEEK_STARTS_ON` | `1` (Monday), the calendar's week start until CLK-230. Everywhere else reads the user's |

## Grouping (`group.ts`)

```ts
groupEntriesByWeekAndDay(entries, { timeZone, weekStartsOn, now })
// → WeekGroup[]: { weekStartDate, start, end, totalSeconds, days: DayGroup[] }
//   DayGroup:   { date, start, totalSeconds, entries }
```

Entries are anything with `{ startedAt: Date; endedAt: Date | null; durationSeconds?: number | null }` (extra fields are
kept). Map Drizzle rows from `time_entries` (`started_at`, `ended_at`, `duration_seconds`) to these camelCase names.
Weeks, days and entries are newest first. An entry belongs to the local day (and week) of `startedAt`, even when it runs
past midnight. Row seconds are `durationSeconds`, else `endedAt - startedAt`; a running entry (`endedAt: null`) counts up
to the injected `now`. Day and week totals are exact integer sums of their rows.

Consumers should convert a `RangePresetName` to `{ start, end }` and filter on `started_at >= start AND started_at < end`.
