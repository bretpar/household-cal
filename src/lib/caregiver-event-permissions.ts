import type { CalendarEvent, CalendarSource } from "./family-data";
import { formatInTimeZone } from "date-fns-tz";

export function caregiverWritableSource(source: Pick<CalendarSource, "provider" | "active" | "display_mode"> & { calendar_kind?: string }): boolean {
  return source.active && source.display_mode === "events" && (source.provider === "google" ||
    (source.provider === "local" && (source.calendar_kind === "household_default" || source.calendar_kind === "custom")));
}

/** All touched days, not merely an overlapping authorized date. End is exclusive. */
export function caregiverEventDays(event: Pick<CalendarEvent, "start_at" | "end_at" | "all_day">, timezone: string): string[] {
  const start = Date.parse(event.start_at), end = Date.parse(event.end_at);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) throw new Error("Choose valid event times");
  const first = event.all_day ? new Date(start).toISOString().slice(0, 10) : formatInTimeZone(start, timezone, "yyyy-MM-dd");
  const last = event.all_day ? new Date(end - 1).toISOString().slice(0, 10) : formatInTimeZone(end - 1, timezone, "yyyy-MM-dd");
  const days: string[] = [];
  for (let day = first; day <= last; day = new Date(Date.parse(`${day}T00:00:00Z`) + 86400000).toISOString().slice(0, 10)) {
    days.push(day);
    if (days.length > 32) throw new Error("Choose an event lasting at most 32 days");
  }
  return days;
}

export function assertCaregiverDateScope(restricted: boolean, dates: Set<string>, touched: string[], scope: string, repeating: boolean, createsRepeat: boolean) {
  if (!restricted) return;
  if ((repeating && scope !== "this") || createsRepeat) throw new Error("Shift-day access allows individual events or occurrences, not whole series");
  if (!touched.length || touched.some(day => !dates.has(day))) throw new Error("You may change events only on your authorized shift dates");
}