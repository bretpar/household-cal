/**
 * Turns household events into the day-grouped content of a summary email.
 *
 * Pure and timezone-aware: recurrence is expanded over `yyyy-MM-dd` day keys in
 * the household timezone, and every event's clock time comes from its own
 * wall-clock time in that zone, so DST shifts never move an event's label.
 */

import { annualHitsDay, parseRecurrenceRule } from "@/lib/family-data";

import {
  addDays,
  daysBetween,
  dayKeyInZone,
  mondayOf,
  parseDayKey,
  weekdayCode,
  weekdayIndex,
  type SummaryFrequency,
  type SummaryWindow,
} from "./window";

export interface SummaryMember {
  id: string;
  initial: string;
  color: string;
}

export interface SummaryEvent {
  id: string;
  title: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  calendar_source_id: string | null;
  /** Connected calendars that carry this event when its canonical row belongs to the main calendar. */
  linked_calendar_source_ids?: string[];
  display_mode?: string | null;
  recurrence_rule: string | null;
  recurrence_until: string | null;
  excluded_dates?: string[] | null;
  participants?: { member_id: string; weekdays: string[] | null }[];
  member_ids?: string[];
  /** palette name of the event's category colour; null = Uncategorized */
  category_color?: string | null;
  category_name?: string | null;
  /** stable Google identity, when the event came from a synced calendar */
  external_event_id?: string | null;
  external_recurring_event_id?: string | null;
}

export interface SummaryBadge {
  initial: string;
  color: string;
}

export interface SummaryItem {
  title: string;
  time: string;
  allDay: boolean;
  badges: SummaryBadge[];
  /** visual only: category colour/name drive the email card accent + icon */
  categoryColor?: string | null;
  categoryName?: string | null;
  sortKey: number;
}

export interface SummaryDay {
  dayKey: string;
  label: string;
  items: SummaryItem[];
}

/** Which calendars a recipient's email is built from. Empty = every calendar. */
export interface CalendarSelection {
  sourceIds: string[];
  /** the household's main calendar — owns events stored without a source */
  mainSourceId?: string | null;
}

function participantsOn(event: SummaryEvent, dayKey: string): string[] {
  const code = weekdayCode(dayKey);
  const source =
    event.participants && event.participants.length > 0
      ? event.participants
      : (event.member_ids ?? []).map((member_id) => ({ member_id, weekdays: null }));
  return source
    .filter((p) => !p.weekdays || p.weekdays.length === 0 || p.weekdays.includes(code))
    .map((p) => p.member_id);
}

function hasParticipantsOn(event: SummaryEvent, dayKey: string): boolean {
  const hasRules = (event.participants ?? []).some((p) => p.weekdays && p.weekdays.length > 0);
  if (!hasRules) return true;
  return participantsOn(event, dayKey).length > 0;
}

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;

/**
 * True when a day key satisfies a monthly BYDAY token such as "WE" (every
 * Wednesday of the month), "1WE" (first Wednesday) or "-1WE" (last
 * Wednesday). Mirrors matchesMonthlyByDayToken in src/lib/family-data.ts so
 * email summaries expand monthly BYDAY rules exactly like the calendar UI.
 */
function matchesMonthlyByDayToken(dayKey: string, token: string): boolean {
  const match = /^(-?\d+)?(MO|TU|WE|TH|FR|SA|SU)$/.exec(token);
  if (!match) return false;
  const { year, month, day } = parseDayKey(dayKey);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (DAY_CODES[date.getUTCDay()] !== match[2]) return false;
  const ordinal = match[1] ? Number(match[1]) : null;
  if (ordinal === null) return true;
  if (ordinal > 0) {
    // nth occurrence of this weekday within the month
    return Math.floor((day - 1) / 7) + 1 === ordinal;
  }
  // negative ordinal counts from the end of the month (-1 = last):
  // exactly |ordinal| - 1 more occurrences of this weekday remain this month
  let remaining = 0;
  for (let d = day + 7; ; d += 7) {
    const probe = new Date(Date.UTC(year, month - 1, d));
    if (probe.getUTCMonth() !== month - 1) break;
    remaining++;
  }
  return remaining === Math.abs(ordinal) - 1;
}

/** Zero-based occurrence index for a monthly BYDAY series, or null. */
function monthlyByDayIndex(startKey: string, dayKey: string, rule: { interval: number; byDay: string[] }): number | null {
  const start = parseDayKey(startKey);
  const day = parseDayKey(dayKey);
  const months = (day.year - start.year) * 12 + (day.month - start.month);
  if (months % rule.interval !== 0) return null;
  const matches = (key: string) => rule.byDay.some((t) => matchesMonthlyByDayToken(key, t));
  if (!matches(dayKey)) return null;
  // Count matching days from the series start so COUNT limits stay correct.
  let index = 0;
  for (let key = startKey; key < dayKey; key = addDays(key, 1)) {
    const d = parseDayKey(key);
    const m = (d.year - start.year) * 12 + (d.month - start.month);
    if (m % rule.interval === 0 && matches(key)) index++;
  }
  return index;
}

/** Mirrors family-data's allDayDate compatibility, using the household zone for legacy instants. */
function allDayKey(value: string, timeZone: string): string {
  const utcTime = value.slice(11, 19);
  return utcTime === "00:00:00" || utcTime === "23:59:59"
    ? value.slice(0, 10)
    : dayKeyInZone(new Date(value), timeZone);
}

export function occursOnDayKey(event: SummaryEvent, dayKey: string, timeZone: string): boolean {
  const startKey = event.all_day
    ? allDayKey(event.start_at, timeZone)
    : dayKeyInZone(new Date(event.start_at), timeZone);
  const rule = parseRecurrenceRule(event.recurrence_rule);
  if (rule?.freq === "YEARLY") {
    const endKey = event.all_day ? allDayKey(event.end_at, timeZone) : startKey;
    return annualHitsDay(
      rule,
      startKey,
      endKey,
      dayKey,
      event.excluded_dates,
      event.recurrence_until,
    );
  }
  if (event.excluded_dates?.includes(dayKey)) return false;
  if (event.recurrence_until && dayKey > event.recurrence_until) return false;

  if (!rule) {
    if (!event.all_day) return dayKey === startKey;
    const endKey = allDayKey(event.end_at, timeZone);
    // Stored all-day ends are inclusive; malformed earlier ends clamp to the start.
    return dayKey >= startKey && dayKey <= (endKey < startKey ? startKey : endKey);
  }

  const dayDiff = daysBetween(startKey, dayKey);
  if (dayDiff < 0) return false;

  let index: number | null = null;
  if (rule.freq === "DAILY") {
    index = dayDiff % rule.interval === 0 ? dayDiff / rule.interval : null;
  } else if (rule.freq === "MONTHLY") {
    if (rule.byDay && rule.byDay.length > 0) {
      // BYDAY form: "WE" (every Wednesday), "1WE" (first), "-1WE" (last)
      index = monthlyByDayIndex(startKey, dayKey, { interval: rule.interval, byDay: rule.byDay });
    } else {
      // Day-of-month form: repeats on the same numbered day each month.
      const start = parseDayKey(startKey);
      const day = parseDayKey(dayKey);
      if (start.day !== day.day) return false;
      const months = (day.year - start.year) * 12 + (day.month - start.month);
      index = months % rule.interval === 0 ? months / rule.interval : null;
    }
  } else if (rule.freq === "WEEKLY") {
    const codes = rule.byDay ?? [weekdayCode(startKey)];
    if (!codes.includes(weekdayCode(dayKey))) return false;
    const weeks = Math.abs(daysBetween(mondayOf(startKey), mondayOf(dayKey)) / 7);
    if (weeks % rule.interval !== 0) return false;
    const order = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
    const inWeek = [...codes]
      .sort((a, b) => order.indexOf(a) - order.indexOf(b))
      .indexOf(weekdayCode(dayKey));
    index = (weeks / rule.interval) * codes.length + inWeek;
  }

  if (index === null) return false;
  if (rule.count !== null && index >= rule.count) return false;
  return true;
}

/** Keeps only the events a recipient is allowed to see, coverage layers aside. */
export function eventsForSelection(
  events: SummaryEvent[],
  selection: CalendarSelection,
): SummaryEvent[] {
  const allowed = new Set(selection.sourceIds);
  return events.filter((event) => {
    if (allowed.size > 0) {
      // An explicitly selected calendar is included whatever its display style.
      if (event.calendar_source_id && allowed.has(event.calendar_source_id)) return true;
      if (event.linked_calendar_source_ids?.some((sourceId) => allowed.has(sourceId))) return true;
      if (event.calendar_source_id) return false;
      // events stored without a calendar belong to the household's main calendar
      return selection.mainSourceId ? allowed.has(selection.mainSourceId) : false;
    }
    // No explicit selection: keep the previous default of skipping coverage layers.
    return event.display_mode !== "coverage_background";
  });
}


function clockLabel(hour: number, minute: number): string {
  const h = ((hour % 24) + 24) % 24;
  const suffix = h >= 12 ? "PM" : "AM";
  const display = h % 12 === 0 ? 12 : h % 12;
  return `${display}:${String(minute).padStart(2, "0")} ${suffix}`;
}

function wallClock(date: Date, timeZone: string): { hour: number; minute: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(date);
  const out: Record<string, number> = {};
  for (const p of parts) if (p.type !== "literal") out[p.type] = Number(p.value);
  return { hour: out["hour"] ?? 0, minute: out["minute"] ?? 0 };
}

export function formatDayLabel(dayKey: string): string {
  const { year, month, day } = parseDayKey(dayKey);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "long",
    month: "long",
    day: "numeric",
  });
}

export function formatLongDate(dayKey: string): string {
  const { year, month, day } = parseDayKey(dayKey);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
    day: "numeric",
  });
}

export function formatShortDate(dayKey: string): string {
  const { year, month, day } = parseDayKey(dayKey);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "short",
    day: "numeric",
  });
}

export function formatMonthName(dayKey: string): string {
  const { year, month } = parseDayKey(dayKey);
  return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    month: "long",
  });
}

/** Weekday codes a recipient receives. Empty/undefined = every day. */
export type WeekdaySelection = string[] | null | undefined;

export function includesWeekday(selection: WeekdaySelection, dayKey: string): boolean {
  if (!selection || selection.length === 0) return true;
  return selection.includes(weekdayCode(dayKey));
}

/** Days inside the window that a recipient's day filter keeps. */
export function selectedDaysInWindow(window: SummaryWindow, selection: WeekdaySelection): string[] {
  const days: string[] = [];
  for (let dayKey = window.startDayKey; dayKey <= window.endDayKey; dayKey = addDays(dayKey, 1)) {
    if (includesWeekday(selection, dayKey)) days.push(dayKey);
  }
  return days;
}

export function buildSummaryDays(
  events: SummaryEvent[],
  window: SummaryWindow,
  timeZone: string,
  members: SummaryMember[],
  weekdays?: WeekdaySelection,
): SummaryDay[] {
  const memberById = new Map(members.map((m) => [m.id, m]));
  const days: SummaryDay[] = [];

  for (let dayKey = window.startDayKey; dayKey <= window.endDayKey; dayKey = addDays(dayKey, 1)) {
    // recipient day filter is applied after calendar filtering
    if (!includesWeekday(weekdays, dayKey)) continue;
    const items: SummaryItem[] = [];
    // Guard against duplicate stored rows for the same Google occurrence
    // rendering twice in one email. Only effectively identical Google-backed
    // rows are suppressed; events with the same external id but different
    // title/times are treated as distinct and kept.
    const seenGoogleOccurrences = new Set<string>();
    for (const event of events) {
      if (!occursOnDayKey(event, dayKey, timeZone)) continue;
      if (!hasParticipantsOn(event, dayKey)) continue;
      if (event.calendar_source_id && (event.external_event_id || event.external_recurring_event_id)) {
        const dedupeKey = [
          event.calendar_source_id,
          event.external_event_id ?? "",
          event.external_recurring_event_id ?? "",
          event.start_at,
          event.end_at,
          event.title,
          dayKey,
        ].join("|");
        if (seenGoogleOccurrences.has(dedupeKey)) continue;
        seenGoogleOccurrences.add(dedupeKey);
      }

      const badges = participantsOn(event, dayKey)
        .map((id) => memberById.get(id))
        .filter((m): m is SummaryMember => Boolean(m))
        .map((m) => ({ initial: m.initial, color: m.color }));

      if (event.all_day) {
        items.push({
          title: event.title,
          time: "All day",
          allDay: true,
          badges,
          categoryColor: event.category_color ?? null,
          categoryName: event.category_name ?? null,
          sortKey: 9999,
        });
        continue;
      }
      const start = wallClock(new Date(event.start_at), timeZone);
      const durationMinutes = Math.max(
        0,
        Math.round(
          (new Date(event.end_at).getTime() - new Date(event.start_at).getTime()) / 60_000,
        ),
      );
      const endTotal = start.hour * 60 + start.minute + durationMinutes;
      items.push({
        title: event.title,
        time: `${clockLabel(start.hour, start.minute)} – ${clockLabel(Math.floor(endTotal / 60), endTotal % 60)}`,
        allDay: false,
        badges,
        categoryColor: event.category_color ?? null,
        categoryName: event.category_name ?? null,
        sortKey: start.hour * 60 + start.minute,
      });
    }
    if (items.length === 0) continue;
    items.sort((a, b) => a.sortKey - b.sortKey || a.title.localeCompare(b.title));
    days.push({ dayKey, label: formatDayLabel(dayKey), items });
  }
  return days;
}

export interface SummaryCopy {
  subject: string;
  heading: string;
  intro: string;
  emptyMessage: string;
}

export function summaryCopy(
  frequency: SummaryFrequency,
  window: SummaryWindow,
  brand = "Our Family Calendar",
): SummaryCopy {
  if (frequency === "daily") {
    const { year } = parseDayKey(window.startDayKey);
    return {
      subject: `${brand} · Tomorrow`,
      heading: "Your day at a glance",
      intro: `${formatLongDate(window.startDayKey)}, ${year}`,
      emptyMessage: "No activities are scheduled for tomorrow.",
    };
  }
  if (frequency === "weekly") {
    const { year } = parseDayKey(window.endDayKey);
    return {
      subject: `${brand} · Week of ${formatShortDate(window.startDayKey)}`,
      heading: "Your week at a glance",
      intro: `${formatLongDate(window.startDayKey)} – ${formatLongDate(window.endDayKey)}, ${year}`,
      emptyMessage: "No activities are scheduled for this week.",
    };
  }
  const month = formatMonthName(window.startDayKey);
  const { year } = parseDayKey(window.startDayKey);
  return {
    subject: `${brand} · ${month}`,
    heading: "Your month at a glance",
    intro: `${month} ${year}`,
    emptyMessage: `No activities are scheduled for ${month}.`,
  };
}

// re-exported for convenience in server code
export { weekdayIndex };

/**
 * Caregiver "scheduled days only" summary: days come solely from the shifts
 * assigned to this caregiver; related events appear only on those days.
 */
export function buildCaregiverShiftDays(
  shiftEvents: SummaryEvent[],
  relatedEvents: SummaryEvent[],
  window: SummaryWindow,
  timeZone: string,
  members: SummaryMember[],
): SummaryDay[] {
  const shiftDayKeys = new Set(
    buildSummaryDays(shiftEvents, window, timeZone, members).map((d) => d.dayKey),
  );
  if (shiftDayKeys.size === 0) return [];
  const shiftIds = new Set(shiftEvents.map((e) => e.id));
  const combined = [...shiftEvents, ...relatedEvents.filter((e) => !shiftIds.has(e.id))];
  return buildSummaryDays(combined, window, timeZone, members).filter((d) =>
    shiftDayKeys.has(d.dayKey),
  );
}

export function caregiverSummaryCopy(name: string, window: SummaryWindow): SummaryCopy {
  const range =
    window.startDayKey === window.endDayKey
      ? formatShortDate(window.startDayKey)
      : `${formatShortDate(window.startDayKey)} – ${formatShortDate(window.endDayKey)}`;
  const title = `${name}'s schedule — ${range}`;
  return {
    subject: title,
    heading: title,
    intro: "Here are the days you're scheduled.",
    emptyMessage: "You have no scheduled shifts in this period.",
  };
}
