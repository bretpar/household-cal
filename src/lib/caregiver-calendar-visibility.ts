import { formatInTimeZone, fromZonedTime } from "date-fns-tz";
import type { CalendarEvent } from "./family-data";

/** Emit only household-local authorized dates; never send a gated master to the combined calendar. */
export function authorizedCalendarSlices(events: CalendarEvent[], dates: Set<string>, timezone: string): CalendarEvent[] {
  return events.flatMap(event => {
    if (event.recurrence_rule) return [];
    const start = Date.parse(event.start_at), end = Date.parse(event.end_at);
    const first = event.all_day ? event.start_at.slice(0, 10) : formatInTimeZone(start, timezone, "yyyy-MM-dd");
    const last = event.all_day ? new Date(Math.max(start, end - 1)).toISOString().slice(0, 10) : formatInTimeZone(Math.max(start, end - 1), timezone, "yyyy-MM-dd");
    return [...dates].sort().filter(key => key >= first && key <= last).map(key => {
      const next = new Date(Date.parse(`${key}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);
      const dayStart = fromZonedTime(`${key}T00:00:00`, timezone).getTime();
      const dayEnd = fromZonedTime(`${next}T00:00:00`, timezone).getTime();
      return { ...event, id: `${event.id}::visible:${key}`, read_only: true, shift_gate: false, work_timezone: timezone,
        caregiver_event_id: event.caregiver_event_id ?? event.id,
        caregiver_occurrence_day: event.caregiver_occurrence_day ?? key,
        caregiver_full_span: event.all_day ? first === key && last === key : start >= dayStart && end <= dayEnd,
        start_at: event.all_day ? `${key}T00:00:00Z` : new Date(Math.max(start, dayStart)).toISOString(),
        end_at: event.all_day ? `${key}T23:59:59Z` : new Date(Math.min(end, dayEnd)).toISOString() };
    });
  });
}