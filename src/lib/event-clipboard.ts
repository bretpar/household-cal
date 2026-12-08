/**
 * In-memory "copied event" clipboard shape. Deliberately date-free: pasting
 * always uses the newly chosen day and keeps the copied times.
 * Lives in its own module so the store never imports form components.
 */
import { differenceInCalendarDays, format } from "date-fns";

import type { EventType, MemberId, Occurrence } from "@/lib/family-data";

export interface EventClipboard {
  title: string;
  startTime: string;
  endTime: string;
  /** Number of calendar days between the copied occurrence's start and end. */
  endDayOffset: number;
  allDay: boolean;
  members: MemberId[];
  eventType: EventType;
  /** copied category, or null for Uncategorized */
  categoryId: string | null;
  location: string;
  notes: string;
  babysitterNeeded: boolean;
  calendar_source_id: string | null;
}

/** A single occurrence of a series copies as a one-off event, never as a new series. */
export function clipboardFromOccurrence(occurrence: Occurrence): EventClipboard {
  const { event, start, end } = occurrence;
  return {
    title: event.title,
    startTime: format(start, "HH:mm"),
    endTime: format(end, "HH:mm"),
    endDayOffset: Math.max(0, differenceInCalendarDays(end, start)),
    allDay: event.all_day,
    // a copied occurrence keeps only the people scheduled that day
    members: [...occurrence.member_ids],

    eventType: event.event_type,
    categoryId: event.category_id ?? null,
    location: event.location ?? "",
    notes: event.notes ?? "",
    babysitterNeeded: event.babysitter_needed === true,
    // read-only (Apple) calendars can't receive copies; fall back to the default
    calendar_source_id: event.read_only ? null : (event.calendar_source_id ?? null),
  };
}
