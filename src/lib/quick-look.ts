import { addDays } from "date-fns";
import { expandOccurrences, isCoverage, occurrenceMatchesFilter, occurrenceOccursOnDay, type CalendarEvent, type MemberId } from "./family-data";

/** Presentation configuration, independent of the data adapter and standard views. */
export const QUICK_LOOK_DAYS = { portrait: 7, landscape: 7 };
export const QUICK_LOOK_WEEK_BATCH = 4;

export function quickLookDays(events: CalendarEvent[], selectedMembers: MemberId[], start: Date, count: number) {
  const occurrences = expandOccurrences(events, start, addDays(start, count))
    .filter(o => isCoverage(o.event) || occurrenceMatchesFilter(o, selectedMembers));
  return Array.from({ length: count }, (_, index) => {
    const date = addDays(start, index);
    return { date, occurrences: occurrences.filter(o => occurrenceOccursOnDay(o, date)) };
  });
}