/**
 * Household-agnostic calendar domain model.
 *
 * Shapes mirror the database tables (families / family_users / family_members /
 * calendar_sources / events / event_members / activities). Nothing in this file
 * assumes a particular household, member set, initial, color or calendar name —
 * every value is derived from database records at runtime.
 */

import {
  addDays,
  differenceInCalendarDays,
  differenceInCalendarWeeks,
  isSameDay,
  startOfDay,
  startOfWeek,
  constructFrom,
} from "date-fns";
import { TZDate } from "@date-fns/tz";

export const copyCalendarDate = (date: Date, value: number = date.getTime()): Date => constructFrom(date, value);
const timedEventDate = (event: Pick<CalendarEvent, "work_timezone">, value: string): Date =>
  event.work_timezone ? new TZDate(Date.parse(value), event.work_timezone) : new Date(value);

export type MemberId = string;
export type FamilyId = string;

export type FamilyRole = "owner" | "editor" | "viewer";
/** Babysitter Needed is private household-management metadata, never a caregiver grant. */
export const canManageBabysitterNeeded = (role: FamilyRole | null | undefined) =>
  role === "owner" || role === "editor";
export type MemberRole = "parent" | "child" | "caregiver" | "other";
export type AccessLevel = "full" | "view_only";

export type EventType =
  | "school"
  | "activity"
  | "work"
  | "childcare"
  | "appointment"
  | "family"
  | "travel"
  | "birthday"
  | "other";

export type DisplayMode = "events" | "coverage_background";
/** `ics` = read-only Apple/iCloud subscription feed. */
export type CalendarProvider = "local" | "google" | "ics";

/** Palette keys a household can assign to its own members. */
export type MemberColor =
  | "sky"
  | "rose"
  | "amber"
  | "sage"
  | "teal"
  | "lilac"
  | "coral"
  | "sand";

export interface Family {
  id: FamilyId;
  name: string;
  role: FamilyRole;
  /** the calendar source the household treats as its Babysitter calendar */
  babysitter_calendar_source_id?: string | null;
}

export interface FamilyMember {
  id: MemberId;
  family_id: FamilyId;
  name: string;
  initial: string;
  color: MemberColor;
  role: MemberRole;
  access: AccessLevel;
  active: boolean;
  sort_order: number;
  /** set when a caregiver was removed with history kept */
  removed_at?: string | null;
  /** caregiver-controlled timesheet email preference */
  timesheet_emails_enabled?: boolean;
  caregiver_payment_type?: "paid" | "unpaid" | null;
  timesheets_enabled?: boolean;
}

export interface CalendarSource {
  id: string;
  family_id: FamilyId;
  name: string;
  provider: CalendarProvider;
  external_calendar_id: string | null;
  display_mode: DisplayMode;
  active: boolean;
  /** New events default to the main connected calendar. */
  is_main: boolean;
  /** Whether this source may be included as a recipient's summary calendar. */
  selectable_in_email: boolean;
  /** appearance colour used for every event imported from this source */
  color?: MemberColor | null;
  /** optional appearance icon key for events from this source; null = none */
  display_icon?: string | null;
  /** family member every imported event is assigned to (ics only) */
  subscription_member_id?: string | null;
  /** local rows only: the household Family calendar, a user-created calendar, or a hidden legacy row */
  calendar_kind?: CalendarKind;
}

export type CalendarKind = "household_default" | "custom" | "legacy_internal";

/** Calendars an event can be saved into: active OFC (Family/custom) and Google. */
export function isWritableDestination(
  s: Pick<CalendarSource, "provider" | "active" | "calendar_kind">,
): boolean {
  if (!s.active) return false;
  if (s.provider === "google") return true;
  return s.provider === "local" && (s.calendar_kind === "household_default" || s.calendar_kind === "custom");
}

/** Weekday code used by RRULE BYDAY and by per-person participation rules. */
export type WeekdayCode = "MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU";

export const WEEKDAY_CODES: { code: WeekdayCode; short: string; label: string }[] = [
  { code: "MO", short: "Mon", label: "Monday" },
  { code: "TU", short: "Tue", label: "Tuesday" },
  { code: "WE", short: "Wed", label: "Wednesday" },
  { code: "TH", short: "Thu", label: "Thursday" },
  { code: "FR", short: "Fri", label: "Friday" },
  { code: "SA", short: "Sat", label: "Saturday" },
  { code: "SU", short: "Sun", label: "Sunday" },
];

/**
 * One participant inside a series. `weekdays === null` means "every occurrence";
 * a list restricts that person to those weekdays only, so a single School series
 * can hold Bailey Mon–Thu and Ellison Tue–Thu.
 */
export interface EventParticipant {
  member_id: MemberId;
  weekdays: WeekdayCode[] | null;
}

export interface CalendarEvent {
  /** Server-sanitized connected-caregiver occurrence identity; never a recurring master. */
  caregiver_event_id?: string;
  caregiver_occurrence_day?: string;
  caregiver_single_occurrence?: boolean;
  caregiver_full_span?: boolean;
  /** Independent caregiver workspace zone; absent for existing household calendars. */
  work_timezone?: string;
  id: string;
  family_id: FamilyId;
  calendar_source_id: string | null;
  /** resolved from the event's calendar source — drives coverage vs. event rendering */
  display_mode: DisplayMode;
  /** true for events imported from a read-only subscription (Apple/iCloud) */
  read_only: boolean;
  /** appearance colour of the calendar this event came from */
  source_color?: MemberColor | null;
  /** appearance icon key of the calendar this event came from */
  source_icon?: string | null;
  /** name of the calendar this event came from */
  source_name?: string | null;
  title: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  location: string | null;
  notes: string | null;
  event_type: EventType;
  /** OFC-only metadata projected only for household Owners and Editors. */
  babysitter_needed?: boolean;
  /** simplified RRULE, null = single event */
  recurrence_rule: string | null;
  /** yyyy-MM-dd last day the series may occur — mirrors RRULE UNTIL */
  recurrence_until: string | null;
  /** yyyy-MM-dd dates removed from the series — mirrors Google EXDATE */
  excluded_dates: string[];
  /** optional household category; null = the system Uncategorized state */
  category_id: string | null;
  external_event_id: string | null;

  external_recurring_event_id: string | null;
  /** every member on the series, with their own weekday rule */
  participants: EventParticipant[];
  /** every member on the series, ignoring weekday rules */
  member_ids: MemberId[];
  /** true for events imported from Google that nobody has been assigned to yet */
  needs_family_assignment: boolean;
  /** ISO timestamp the row was created — powers "recently added" ordering */
  created_at?: string | null;
  /** Row version read in the same statement as details, members and shift. */
  updated_at?: string | null;
  /** Recurring-split lineage, read in the same statement as the row. */
  split_from_event_id?: string | null;
  split_from_date?: string | null;
  /** Babysitter-calendar shift assignment (visible to editors; caregivers see only their own). */
  shift_assignment?:
    | { kind: "caregiver"; family_member_id: string }
    | { kind: "other"; name: string }
    | { kind: "none" }
    | null;
  /** shift_days_only caregivers: this is one of their own assigned shifts */
  is_my_shift?: boolean;
  /** shift_days_only caregivers: show only on days one of their shifts occurs */
  shift_gate?: boolean;
}



export interface FamilyActivity {
  id: string;
  family_id: FamilyId;
  name: string;
  event_type: EventType;
  location: string | null;
  schedule_label: string | null;
  recurrence_rule: string | null;
  active: boolean;
  member_ids: MemberId[];
}

/**
 * The single canonical event classification. Stored as `event_type` for data
 * compatibility; presented to users as the one and only "Category" dropdown.
 */
export const EVENT_TYPES: { id: EventType; label: string }[] = [
  { id: "school", label: "School" },
  { id: "activity", label: "Activity" },
  { id: "appointment", label: "Appointment" },
  { id: "childcare", label: "Childcare" },
  { id: "family", label: "Family" },
  { id: "travel", label: "Travel" },
  { id: "birthday", label: "Birthday" },
  { id: "work", label: "Work" },
  { id: "other", label: "Other" },
];

/** Canonical display label for the classification, whatever the source of the event. */
export function activityLabel(type: EventType | string | null | undefined): string {
  return EVENT_TYPES.find((t) => t.id === type)?.label ?? "Other";
}

/**
 * Childcare answers "who is covering this time", so it renders as a soft
 * background layer in Day/Week rather than as a competing event card.
 */
export function isChildcare(event: Pick<CalendarEvent, "event_type">): boolean {
  return event.event_type === "childcare";
}


export const RECURRENCE_OPTIONS = [
  { id: "none", label: "Does not repeat", rule: null },
  { id: "daily", label: "Daily", rule: "FREQ=DAILY" },
  { id: "weekly", label: "Weekly", rule: "FREQ=WEEKLY" },
  { id: "biweekly", label: "Every 2 weeks", rule: "FREQ=WEEKLY;INTERVAL=2" },
  { id: "monthly", label: "Monthly", rule: "FREQ=MONTHLY" },
  { id: "custom", label: "Custom days by person", rule: "CUSTOM" },
] as const;

export interface MemberStyle {
  badge: string;
  soft: string;
  ring: string;
  dot: string;
}

/**
 * Static class map so Tailwind can see every palette utility.
 * Badge text uses the palette's own dark "ink" shade for contrast on pastels.
 */
export const MEMBER_PALETTE: Record<MemberColor, MemberStyle> = {
  sky: {
    badge: "bg-member-sky text-member-sky-ink",
    soft: "bg-member-sky-soft",
    ring: "ring-member-sky",
    dot: "bg-member-sky",
  },
  rose: {
    badge: "bg-member-rose text-member-rose-ink",
    soft: "bg-member-rose-soft",
    ring: "ring-member-rose",
    dot: "bg-member-rose",
  },
  amber: {
    badge: "bg-member-amber text-member-amber-ink",
    soft: "bg-member-amber-soft",
    ring: "ring-member-amber",
    dot: "bg-member-amber",
  },
  sage: {
    badge: "bg-member-sage text-member-sage-ink",
    soft: "bg-member-sage-soft",
    ring: "ring-member-sage",
    dot: "bg-member-sage",
  },
  teal: {
    badge: "bg-member-teal text-member-teal-ink",
    soft: "bg-member-teal-soft",
    ring: "ring-member-teal",
    dot: "bg-member-teal",
  },
  lilac: {
    badge: "bg-member-lilac text-member-lilac-ink",
    soft: "bg-member-lilac-soft",
    ring: "ring-member-lilac",
    dot: "bg-member-lilac",
  },
  coral: {
    badge: "bg-member-coral text-member-coral-ink",
    soft: "bg-member-coral-soft",
    ring: "ring-member-coral",
    dot: "bg-member-coral",
  },
  sand: {
    badge: "bg-member-sand text-member-sand-ink",
    soft: "bg-member-sand-soft",
    ring: "ring-member-sand",
    dot: "bg-member-sand",
  },
};

export const MEMBER_COLORS = Object.keys(MEMBER_PALETTE) as MemberColor[];

export const FALLBACK_MEMBER_STYLE: MemberStyle = {
  badge: "bg-surface-muted text-muted-foreground",
  soft: "bg-surface-muted",
  ring: "ring-border",
  dot: "bg-border",
};

export function styleForColor(color: string | undefined): MemberStyle {
  return MEMBER_PALETTE[(color ?? "") as MemberColor] ?? FALLBACK_MEMBER_STYLE;
}

/** id -> style map for a household's own members. */
export function buildMemberStyles(members: FamilyMember[]): Record<MemberId, MemberStyle> {
  return Object.fromEntries(members.map((m) => [m.id, styleForColor(m.color)]));
}

/** Monday of the given week — views are Monday-first. */
export function anchorMonday(today = new Date()): Date {
  return startOfWeek(today, { weekStartsOn: 1 });
}

/* ------------------------------------------------------- recurrence expansion */

export interface Occurrence {
  key: string;
  event: CalendarEvent;
  start: Date;
  end: Date;
  /** members taking part on this specific day (per-person weekday rules applied) */
  member_ids: MemberId[];
}


const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

export interface ParsedRule {
  freq: "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
  byMonth?: number;
  byMonthDay?: number;
  interval: number;
  byDay: string[] | null;
  count: number | null;
}

export function parseRecurrenceRule(rule: string | null): ParsedRule | null {
  if (!rule || rule === "CUSTOM") return null;
  const parts = Object.fromEntries(
    rule.split(";").map((p) => {
      const [k, v] = p.split("=");
      return [k, v ?? ""];
    }),
  );
  const freq = parts["FREQ"];
  // Unknown schedules retain their stored event, never an inferred weekly series.
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY" && freq !== "YEARLY") return null;
  const count = Number(parts["COUNT"] ?? 0);
  return {
    freq,
    ...(freq === "YEARLY" && parts["BYMONTH"] ? { byMonth: Number(parts["BYMONTH"]) } : {}),
    ...(freq === "YEARLY" && parts["BYMONTHDAY"]
      ? { byMonthDay: Number(parts["BYMONTHDAY"]) }
      : {}),
    interval: Number(parts["INTERVAL"] ?? 1) || 1,
    byDay: parts["BYDAY"] ? parts["BYDAY"].split(",") : null,
    count: count > 0 ? count : null,
  };
}

const parseRule = parseRecurrenceRule;

/** Builds a rule string, folding an occurrence count into it when present. */
export function withRecurrenceCount(rule: string | null, count: number | null): string | null {
  if (!rule || rule === "CUSTOM") return rule;
  const base = rule
    .split(";")
    .filter((p) => !p.startsWith("COUNT="))
    .join(";");
  return count && count > 0 ? `${base};COUNT=${Math.floor(count)}` : base;
}

/** yyyy-MM-dd key used for EXDATE / UNTIL comparisons. */
export function dayKey(day: Date): string {
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
}

/**
 * Reads a `yyyy-MM-dd` calendar date as a *local* date. Never use
 * `new Date("2026-09-30")` for calendar dates: that is parsed as UTC midnight
 * and lands on the previous day west of Greenwich.
 */
export function localDateFromKey(key: string): Date {
  const [y, m, d] = key.slice(0, 10).split("-").map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
}

/**
 * The calendar date an event begins on.
 *
 * All-day rows (Google `start.date`, ICS `DATE` values) are stored at UTC
 * midnight, so their calendar date is the date part of the stored value — it
 * must never be shifted into the viewer's timezone. Timed events keep their
 * real instant.
 */
export function eventStartDay(event: Pick<CalendarEvent, "start_at" | "all_day" | "work_timezone">): Date {
  return event.all_day ? allDayDate(event.start_at) : startOfDay(timedEventDate(event, event.start_at));
}

/**
 * The calendar date of one end of an all-day row.
 *
 * Date-only rows are stored at UTC midnight / UTC 23:59:59, so their date is
 * the date part of the stored value. Older rows written by the in-app form
 * stored a local wall-clock instant instead; those are recognised by their
 * off-convention UTC time of day and read in the viewer's own timezone, so a
 * one-day event never bleeds into the following day.
 */
function allDayDate(value: string): Date {
  const instant = new Date(value);
  const utcTime = value.slice(11, 19);
  const dateOnlyConvention = utcTime === "00:00:00" || utcTime === "23:59:59";
  return dateOnlyConvention ? localDateFromKey(value) : startOfDay(instant);
}

/** Inclusive last calendar date of an event (all-day ranges can span days). */
export function eventEndDay(
  event: Pick<CalendarEvent, "start_at" | "end_at" | "all_day" | "work_timezone">,
): Date {
  if (!event.all_day) return startOfDay(timedEventDate(event, event.end_at));
  const end = allDayDate(event.end_at);
  const start = eventStartDay(event);
  return end < start ? start : end;
}


/**
 * True when `day` satisfies a monthly BYDAY token such as "WE" (every
 * Wednesday of the month), "1WE" (first Wednesday) or "-1WE" (last
 * Wednesday).
 */
function matchesMonthlyByDayToken(day: Date, token: string): boolean {
  const match = /^(-?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(token);
  if (!match) return false;
  if (DAY_CODES[day.getDay()] !== match[2]) return false;
  const ordinal = match[1] ? Number(match[1]) : null;
  if (ordinal === null) return true;
  if (ordinal > 0) {
    // nth occurrence of this weekday within the month
    return Math.floor((day.getDate() - 1) / 7) + 1 === ordinal;
  }
  // negative ordinal counts from the end of the month (-1 = last):
  // exactly |ordinal| - 1 more occurrences of this weekday remain this month
  let remaining = 0;
  for (let d = addDays(day, 7); d.getMonth() === day.getMonth(); d = addDays(d, 7)) {
    remaining++;
  }
  return remaining === Math.abs(ordinal) - 1;
}

/**
 * Test one requested calendar date. UTC is only a coordinate system for the
 * already resolved day keys. A multi-day anniversary keeps its calendar span.
 */
export function annualHitsDay(
  rule: ParsedRule,
  startKey: string,
  endKey: string,
  key: string,
  excluded?: string[] | null,
  until?: string | null,
): boolean {
  if (key < startKey || !Number.isSafeInteger(rule.interval) || rule.interval < 1) return false;
  const start = new Date(startKey);
  const firstYear = start.getUTCFullYear();
  const month = (rule.byMonth ?? start.getUTCMonth() + 1) - 1;
  const date = rule.byMonthDay ?? start.getUTCDate();
  const span = Math.max(0, Date.parse(endKey) - start.getTime());
  const target = Date.parse(key);
  const last = Math.floor((new Date(key).getUTCFullYear() - firstYear) / rule.interval);

  // Only single-date annual rules are representable here. Never guess a
  // weekday or anniversary for compound selectors.
  const ordinal =
    rule.byDay?.length === 1 && rule.byMonth && !rule.byMonthDay
      ? /^(-?[1-5])(SU|MO|TU|WE|TH|FR|SA)$/.exec(rule.byDay[0]!)
      : null;
  if (
    !(month >= 0 && month < 12 && Number.isInteger(month)) ||
    !(Number.isInteger(date) && date !== 0 && Math.abs(date) <= 31) ||
    (rule.byDay && !ordinal)
  ) {
    return (
      target <= start.getTime() + span &&
      !excluded?.includes(startKey) &&
      (!until || startKey <= until)
    );
  }

  function anniversary(index: number): number {
    const year = firstYear + index * rule.interval;
    const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    let day = date < 0 ? lastDay + 1 + date : date;
    if (ordinal) {
      const n = Number(ordinal[1]);
      const weekday = DAY_CODES.findIndex((code) => code === ordinal[2]);
      const direction = Math.sign(n);
      const edge = n > 0 ? 1 : lastDay;
      const edgeWeekday = new Date(Date.UTC(year, month, edge)).getUTCDay();
      const offset = (direction * (weekday - edgeWeekday) + 7) % 7;
      day = edge + direction * (offset + 7 * (Math.abs(n) - 1));
    }
    const candidate = new Date(Date.UTC(year, month, day));
    // Feb 29 and fifth weekdays may not exist. Never roll into another month.
    return candidate.getUTCMonth() === month ? candidate.getTime() : NaN;
  }

  // Only consider starts that could overlap the requested day, even if
  // the series began decades ago. UNTIL and EXDATE apply to the start.
  for (let i = last; i >= 0; i--) {
    const year = firstYear + i * rule.interval;
    if (Date.UTC(year + 1, 0, 1) <= target - span) break;
    const at = anniversary(i);
    if (!Number.isFinite(at) || at < start.getTime() || at > target || at + span < target) continue;
    const occurrence = new Date(at).toISOString().slice(0, 10);
    if (excluded?.includes(occurrence) || (until && occurrence > until)) continue;
    if (rule.count !== null && i >= rule.count) {
      // Count valid slots, including excluded starts. Gregorian dates repeat
      // every 400 years, so COUNT never requires expanding the series history.
      let prior = anniversary(0) < start.getTime() ? -1 : 0;
      for (let j = 0; j < Math.min(i, 400); j++) {
        if (Number.isFinite(anniversary(j))) prior += 1 + Math.floor((i - 1 - j) / 400);
      }
      if (prior >= rule.count) continue;
    }
    return true;
  }
  return false;
}

/** Zero-based index of a day inside the series, or null when it isn't a hit. */
function occurrenceIndex(start: Date, day: Date, rule: ParsedRule): number | null {
  if (rule.freq === "DAILY") {
    const diff = differenceInCalendarDays(day, startOfDay(start));
    return diff % rule.interval === 0 ? diff / rule.interval : null;
  }
  if (rule.freq === "MONTHLY") {
    const months =
      (day.getFullYear() - start.getFullYear()) * 12 + (day.getMonth() - start.getMonth());
    if (months % rule.interval !== 0) return null;
    if (rule.byDay && rule.byDay.length > 0) {
      // BYDAY form: "2WE" (2nd Wednesday), "-1FR" (last Friday), "MO" (every Monday)
      const matches = (d: Date) => rule.byDay!.some((t) => matchesMonthlyByDayToken(d, t));
      if (!matches(day)) return null;
      // Count matching days from the series start so COUNT limits stay correct.
      let index = 0;
      for (let d = startOfDay(start); d < day; d = addDays(d, 1)) {
        const m = (d.getFullYear() - start.getFullYear()) * 12 + (d.getMonth() - start.getMonth());
        if (m % rule.interval === 0 && matches(d)) index++;
      }
      return index;
    }
    // Day-of-month form: repeats on the same numbered day each month.
    if (day.getDate() !== start.getDate()) return null;
    return months / rule.interval;
  }
  if (rule.freq !== "WEEKLY") return null;
  const days = rule.byDay ?? [DAY_CODES[start.getDay()]!];
  if (!days.includes(DAY_CODES[day.getDay()]!)) return null;
  const weeks = Math.abs(differenceInCalendarWeeks(day, start, { weekStartsOn: 1 }));
  if (weeks % rule.interval !== 0) return null;
  const cycles = weeks / rule.interval;
  const perCycle = days.length;
  const orderInWeek = [...days]
    .sort((a, b) => DAY_CODES.indexOf(a) - DAY_CODES.indexOf(b))
    .indexOf(DAY_CODES[day.getDay()]!);
  return cycles * perCycle + orderInWeek;
}

/** Canonical recurrence test on calendar dates (series must have a rule). */
function seriesHitsDay(
  start: Date,
  day: Date,
  rule: ParsedRule,
  excluded: string[] | null | undefined,
  until: string | null | undefined,
  end: Date = start,
): boolean {
  if (rule.freq === "YEARLY") {
    return annualHitsDay(rule, dayKey(start), dayKey(end), dayKey(day), excluded, until);
  }
  if (excluded?.includes(dayKey(day))) return false;
  if (until && dayKey(day) > until) return false;
  if (differenceInCalendarDays(day, startOfDay(start)) < 0) return false;
  const index = occurrenceIndex(start, day, rule);
  if (index === null) return false;
  if (rule.count !== null && index >= rule.count) return false;
  return true;
}

/**
 * Timezone-neutral form of the calendar's own recurrence test, keyed by
 * yyyy-MM-dd dates already resolved in the household timezone. Used by the
 * secure caregiver projection so it never diverges from the Owner calendar.
 */
export function seriesOccursOnKey(
  series: { recurrence_rule: string | null; recurrence_until: string | null; excluded_dates: string[] | null },
  startKey: string,
  key: string,
): boolean {
  const rule = parseRule(series.recurrence_rule);
  if (!rule) return false;
  return seriesHitsDay(localDateFromKey(startKey), localDateFromKey(key), rule, series.excluded_dates, series.recurrence_until);
}

function occursOn(event: CalendarEvent, day: Date): boolean {
  const start = eventStartDay(event);
  const rule = parseRule(event.recurrence_rule);
  if (!rule) {
    if (event.excluded_dates?.includes(dayKey(day))) return false;
    if (event.recurrence_until && dayKey(day) > event.recurrence_until) return false;
    // A single all-day entry may cover a range of calendar dates.
    if (event.all_day) {
      const key = dayKey(day);
      return key >= dayKey(start) && key <= dayKey(eventEndDay(event));
    }
    if (event.work_timezone) {
      // The displayed calendar date belongs to the workspace, not the device.
      const dayStart = new TZDate(day.getFullYear(), day.getMonth(), day.getDate(), event.work_timezone);
      return Date.parse(event.start_at) < addDays(dayStart, 1).getTime() &&
        Date.parse(event.end_at) > dayStart.getTime();
    }
    const dayStart = startOfDay(day);
    const eventStart = new Date(event.start_at);
    const eventEnd = new Date(event.end_at);
    // Timed intervals are end-exclusive; midnight belongs to the prior day.
    return eventStart < addDays(dayStart, 1) &&
      (eventEnd > dayStart || isSameDay(eventStart, dayStart));
  }
  return seriesHitsDay(
    start,
    day,
    rule,
    event.excluded_dates,
    event.recurrence_until,
    rule.freq === "YEARLY" && event.all_day ? eventEndDay(event) : start,
  );
}

/**
 * Who takes part on a given day. Members without a weekday rule always take
 * part; members with one only appear on their own weekdays.
 */
export function participantsOn(event: CalendarEvent, day: Date): MemberId[] {
  const code = DAY_CODES[day.getDay()] as WeekdayCode;
  const source =
    event.participants.length > 0
      ? event.participants
      : event.member_ids.map((member_id) => ({ member_id, weekdays: null }));
  return source
    .filter((p) => !p.weekdays || p.weekdays.length === 0 || p.weekdays.includes(code))
    .map((p) => p.member_id);
}

/** True when at least one person is scheduled — no empty School days. */
function hasParticipantsOn(event: CalendarEvent, day: Date): boolean {
  const hasRules = event.participants.some((p) => p.weekdays && p.weekdays.length > 0);
  if (!hasRules) return true;
  return participantsOn(event, day).length > 0;
}

/** Plain-language summary of one person's weekdays, e.g. "Mon, Tue, Wed". */
export function describeWeekdays(weekdays: WeekdayCode[] | null): string {
  if (!weekdays || weekdays.length === 0) return "Every day of the series";
  const order = WEEKDAY_CODES.map((d) => d.code);
  return [...weekdays]
    .sort((a, b) => order.indexOf(a) - order.indexOf(b))
    .map((code) => WEEKDAY_CODES.find((d) => d.code === code)?.short ?? code)
    .join(", ");
}

/** Plain-language summary such as "Repeats every Monday until December 14, 2026". */
export function describeRecurrence(event: CalendarEvent): string | null {
  const rule = parseRule(event.recurrence_rule);
  if (!rule) return event.recurrence_rule ? "Repeats on a custom schedule" : null;

  const start = new Date(event.start_at);
  const weekday = start.toLocaleDateString("en-US", { weekday: "long" });
  let base: string;
  if (rule.freq === "DAILY") {
    base = rule.interval === 1 ? "Repeats daily" : `Repeats every ${rule.interval} days`;
  } else if (rule.freq === "YEARLY") {
    base = rule.interval === 1 ? "Repeats yearly" : `Repeats every ${rule.interval} years`;
  } else if (rule.freq === "MONTHLY") {
    base =
      rule.interval === 1
        ? `Repeats monthly on day ${start.getDate()}`
        : `Repeats every ${rule.interval} months`;
  } else {
    base = rule.interval === 1 ? `Repeats every ${weekday}` : `Repeats every ${rule.interval} weeks`;
  }

  if (event.recurrence_until) {
    const [y, m, d] = event.recurrence_until.split("-").map(Number);
    const until = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
    return `${base} until ${until.toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" })}`;
  }
  if (rule.count !== null) {
    return `${base} · ${rule.count} occurrence${rule.count === 1 ? "" : "s"}`;
  }
  return base;
}

export function expandOccurrences(
  events: CalendarEvent[],
  rangeStart: Date,
  rangeEnd: Date,
): Occurrence[] {
  const result: Occurrence[] = [];
  const emittedKeys = new Set<string>();
  const durationOf = (e: CalendarEvent) =>
    new Date(e.end_at).getTime() - new Date(e.start_at).getTime();
  const myShifts = events.filter((e) => e.is_my_shift);
  // A day is unlocked when one of the caregiver's own shifts occurs on it, or
  // an overnight shift from the day before runs into it.
  const unlocked = (day: Date) =>
    myShifts.some((s) => {
      if (occursOn(s, day)) return true;
      const prev = addDays(day, -1);
      if (!occursOn(s, prev)) return false;
      const base = new Date(s.start_at);
      const start = new Date(prev);
      start.setHours(base.getHours(), base.getMinutes(), 0, 0);
      return start.getTime() + durationOf(s) > day.getTime();
    });

  for (let day = startOfDay(rangeStart); day <= rangeEnd; day = addDays(day, 1)) {
    for (const event of events) {
      if (!occursOn(event, day)) continue;
      if (!hasParticipantsOn(event, day)) continue;
      if (event.shift_gate && !unlocked(day)) continue;
      // All-day entries own the whole local calendar day: no artificial clock
      // time, so they stay in the all-day band instead of the hourly grid.
      let start: Date;
      let end: Date;
      if (event.all_day) {
        start = new Date(day);
        start.setHours(0, 0, 0, 0);
        end = new Date(start);
        end.setHours(23, 59, 59, 0);
      } else if (!parseRule(event.recurrence_rule)) {
        // A continuation is the same occurrence, not a new event on this day.
        start = timedEventDate(event, event.start_at);
        end = timedEventDate(event, event.end_at);
      } else if (event.work_timezone) {
        // Repeating times keep their wall-clock hour in the event's own time zone.
        const base = new TZDate(Date.parse(event.start_at), event.work_timezone);
        start = new TZDate(day.getFullYear(), day.getMonth(), day.getDate(), base.getHours(), base.getMinutes(), event.work_timezone);
        end = new TZDate(start.getTime() + durationOf(event), event.work_timezone);
      } else {
        const baseStart = new Date(event.start_at);
        start = new Date(day);
        start.setHours(baseStart.getHours(), baseStart.getMinutes(), 0, 0);
        end = new Date(start.getTime() + durationOf(event));
      }

      const key = `${event.id}-${start.toISOString()}`;
      if (emittedKeys.has(key)) continue;
      emittedKeys.add(key);
      result.push({
        key,
        event,
        start,
        end,
        member_ids: participantsOn(event, day),
      });
    }
  }
  return result.sort((a, b) => a.start.getTime() - b.start.getTime());
}


export function occurrencesForDay(events: CalendarEvent[], day: Date): Occurrence[] {
  return expandOccurrences(events, startOfDay(day), addDays(startOfDay(day), 1));
}

/** Date bucketing without changing the original timed occurrence's identity. */
export function occurrenceOccursOnDay(occurrence: Occurrence, day: Date): boolean {
  if (!occurrence.event.all_day && !parseRule(occurrence.event.recurrence_rule)) {
    return occursOn(occurrence.event, day);
  }
  return isSameDay(occurrence.start, day);
}

/** Coverage rendering is decided by the calendar source's display mode, never by its name. */
export function isCoverage(event: CalendarEvent): boolean {
  return event.display_mode === "coverage_background";
}

export function matchesFilter(event: CalendarEvent, selected: MemberId[]): boolean {
  if (selected.length === 0) return true;
  return event.member_ids.some((id) => selected.includes(id));
}

/** Filtering respects who is actually scheduled on that day. */
export function occurrenceMatchesFilter(occurrence: Occurrence, selected: MemberId[]): boolean {
  if (selected.length === 0) return true;
  return occurrence.member_ids.some((id) => selected.includes(id));
}


export function formatTimeRange(start: Date, end: Date, allDay: boolean): string {
  if (allDay) return "All day";
  const fmt = (d: Date) => {
    const hour = d.getHours();
    const min = d.getMinutes();
    const h = hour % 12 === 0 ? 12 : hour % 12;
    const ampm = hour < 12 ? "a" : "p";
    if (min === 0) return `${h}${ampm}`;
    return `${h}:${String(min).padStart(2, "0")}${ampm}`;
  };
  return `${fmt(start)}–${fmt(end)}`;
}

/** Compact timeline-only range: omit the first meridiem when both ends share it. */
export function formatCompactTimeRange(start: Date, end: Date, allDay: boolean): string {
  if (allDay) return "All day";
  const part = (date: Date) => {
    const hour = date.getHours();
    const minute = date.getMinutes();
    const displayHour = hour % 12 === 0 ? 12 : hour % 12;
    return {
      clock: minute === 0 ? `${displayHour}` : `${displayHour}:${String(minute).padStart(2, "0")}`,
      meridiem: hour < 12 ? "a" : "p",
    };
  };
  const from = part(start);
  const to = part(end);
  return from.meridiem === to.meridiem
    ? `${from.clock}–${to.clock}${to.meridiem}`
    : `${from.clock}${from.meridiem}–${to.clock}${to.meridiem}`;
}
