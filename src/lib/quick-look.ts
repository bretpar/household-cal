import { addDays } from "date-fns";
import { expandOccurrences, formatCompactTimeRange, isCoverage, occurrenceMatchesFilter, occurrenceOccursOnDay, type CalendarEvent, type MemberId } from "./family-data";

/** Presentation configuration, independent of the data adapter and standard views. */
export const QUICK_LOOK_DAYS = { portrait: 5, wide: 7 };

/** Full range on one line, e.g. 745a–515p, 8a–5p, 6–8p; only colons are dropped. */
export function quickLookTime(start: Date, end: Date, allDay: boolean): string {
  return formatCompactTimeRange(start, end, allDay).replace(/:/g, "");
}

export function quickLookDays(events: CalendarEvent[], selectedMembers: MemberId[], start: Date, count: number) {
  const occurrences = expandOccurrences(events, start, addDays(start, count))
    .filter(o => isCoverage(o.event) || occurrenceMatchesFilter(o, selectedMembers));
  return Array.from({ length: count }, (_, index) => {
    const date = addDays(start, index);
    return { date, occurrences: occurrences.filter(o => occurrenceOccursOnDay(o, date)) };
  });
}