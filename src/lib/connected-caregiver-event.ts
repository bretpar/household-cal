import type { CalendarEvent } from "./family-data";

export type ConnectedCaregiverEventIdentity = Pick<
  CalendarEvent,
  "id" | "recurrence_rule" | "caregiver_event_id" | "caregiver_occurrence_day" | "caregiver_single_occurrence"
>;

function validEventId(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validOccurrenceDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/** Resolve only the selected one-off or exact recurring occurrence; ambiguous identities fail closed. */
export function resolveConnectedCaregiverEvent<T extends ConnectedCaregiverEventIdentity>(
  events: readonly T[],
  selected: ConnectedCaregiverEventIdentity,
): T | null {
  if (selected.recurrence_rule || selected.caregiver_single_occurrence || selected.caregiver_occurrence_day !== undefined) {
    if (!validEventId(selected.caregiver_event_id) || !validOccurrenceDay(selected.caregiver_occurrence_day)) return null;
    const matches = events.filter(event =>
      event.caregiver_event_id === selected.caregiver_event_id &&
      event.caregiver_occurrence_day === selected.caregiver_occurrence_day
    );
    return matches.length === 1 ? matches[0]! : null;
  }

  if (!validEventId(selected.id)) return null;
  const exact = events.filter(event => event.id === selected.id);
  return exact.length === 1 ? exact[0]! : null;
}
