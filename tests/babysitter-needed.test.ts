import { describe, expect, it } from "vitest";
import { draftFromFormState, emptyFormState, formStateFromOccurrence } from "@/components/EventForm";
import { canManageBabysitterNeeded, type CalendarEvent, type Occurrence } from "@/lib/family-data";

describe("Babysitter Needed", () => {
  it("is unchecked by default", () => {
    expect(emptyFormState(new Date("2026-12-08T12:00:00Z")).babysitterNeeded).toBe(false);
  });

  it("allows only household Owners and Editors to manage it", () => {
    expect(canManageBabysitterNeeded("owner")).toBe(true);
    expect(canManageBabysitterNeeded("editor")).toBe(true);
    expect(canManageBabysitterNeeded("viewer")).toBe(false);
    expect(canManageBabysitterNeeded(null)).toBe(false);
  });

  it("round-trips the flag and saves both checked and unchecked values", () => {
    const occurrence = {
      event: { id: "event-1", title: "Event", participants: [], member_ids: [], recurrence_rule: null, recurrence_until: null, all_day: false, category_id: null, babysitter_needed: true },
      start: new Date("2026-12-08T09:00:00Z"),
      end: new Date("2026-12-08T10:00:00Z"),
    } as unknown as Occurrence;
    const state = { ...formStateFromOccurrence(occurrence), members: ["member-1"] };
    expect(state.babysitterNeeded).toBe(true);
    expect(draftFromFormState(state).babysitter_needed).toBe(true);
    expect(draftFromFormState({ ...state, babysitterNeeded: false }).babysitter_needed).toBe(false);
  });

  it("treats an unprojected caregiver event as unflagged", () => {
    const occurrence = {
      event: { id: "event-1", title: "Event", participants: [], member_ids: [], recurrence_rule: null, recurrence_until: null, all_day: false, category_id: null } as CalendarEvent,
      start: new Date("2026-12-08T09:00:00Z"),
      end: new Date("2026-12-08T10:00:00Z"),
    } as unknown as Occurrence;
    expect(formStateFromOccurrence(occurrence).babysitterNeeded).toBe(false);
  });
});
