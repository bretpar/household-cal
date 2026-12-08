import { describe, expect, it } from "vitest";

import {
  eventDestinationId,
  draftFromFormState,
  validateFormState,
  type EventFormState,
} from "@/components/EventForm";
import { syncShiftAssignment } from "@/lib/calendar-ops";

const BABYSITTER_CALENDAR = "calendar-babysitter";
const FAMILY_CALENDAR = "calendar-family";
const CAREGIVER = "member-caregiver";

function state(over: Partial<EventFormState> = {}): EventFormState {
  return {
    title: "School run",
    date: "2026-10-12",
    endDate: "2026-10-12",
    startTime: "08:00",
    endTime: "08:30",
    allDay: false,
    members: [],
    eventType: "activity",
    categoryId: null,
    recurrence: "none",
    recurrenceEnd: "never",
    recurrenceUntil: "",
    recurrenceCount: 10,
    weeklyDays: [],
    customizeDays: false,
    memberWeekdays: {},
    location: "",
    notes: "",
    calendarSourceId: FAMILY_CALENDAR,
    babysitter: undefined,
    ...over,
  };
}

const context = {
  babysitterCalendarSourceId: BABYSITTER_CALENDAR,
  fallbackCalendarSourceId: FAMILY_CALENDAR,
};

describe("event member validation", () => {
  it("keeps requiring a family member on a regular family calendar", () => {
    expect(validateFormState(state(), context)).toBe("Choose at least one family member");
  });

  it("still requires a family member off the Babysitter calendar even with a caregiver set", () => {
    expect(
      validateFormState(
        state({ babysitter: { kind: "caregiver", family_member_id: CAREGIVER } }),
        context,
      ),
    ).toBe("Choose at least one family member");
  });

  it("lets a Babysitter calendar event save with an assigned caregiver and no family members", () => {
    expect(
      validateFormState(
        state({
          calendarSourceId: BABYSITTER_CALENDAR,
          babysitter: { kind: "caregiver", family_member_id: CAREGIVER },
        }),
        context,
      ),
    ).toBeNull();
  });

  it("applies the same rule when editing, where the destination comes from the event", () => {
    expect(
      validateFormState(
        state({
          calendarSourceId: null,
          babysitter: { kind: "caregiver", family_member_id: CAREGIVER },
        }),
        { ...context, fallbackCalendarSourceId: BABYSITTER_CALENDAR },
      ),
    ).toBeNull();
    expect(eventDestinationId(state({ calendarSourceId: null }), BABYSITTER_CALENDAR)).toBe(
      BABYSITTER_CALENDAR,
    );
  });

  it("accepts a named sitter who has no household record", () => {
    expect(
      validateFormState(
        state({
          calendarSourceId: BABYSITTER_CALENDAR,
          babysitter: { kind: "other", name: "Ana" },
        }),
        context,
      ),
    ).toBeNull();
  });

  it("still asks who is babysitting before a day can be left to nobody", () => {
    expect(
      validateFormState(
        state({ calendarSourceId: BABYSITTER_CALENDAR, babysitter: null }),
        context,
      ),
    ).toBe("Choose the assigned babysitter");
    expect(
      validateFormState(
        state({ calendarSourceId: BABYSITTER_CALENDAR, babysitter: { kind: "none" } }),
        context,
      ),
    ).toBe("Choose the assigned babysitter");
  });

  it("allows unrelated edits to a legacy unassigned Babysitter-calendar event", () => {
    const legacy = state({ calendarSourceId: BABYSITTER_CALENDAR, babysitter: { kind: "none" } });
    expect(validateFormState(legacy, { ...context, allowUnassigned: true })).toBeNull();
    expect(draftFromFormState(legacy, FAMILY_CALENDAR, BABYSITTER_CALENDAR).babysitter_assignment).toEqual({ kind: "none" });
  });

  it("retains assignment validation for intentional changes from legacy unassigned", () => {
    expect(validateFormState(
      state({ calendarSourceId: BABYSITTER_CALENDAR, babysitter: { kind: "other", name: "" } }),
      { ...context, allowUnassigned: true },
    )).toBe("Enter the babysitter's name");
  });

  it("keeps childcare optional", () => {
    expect(validateFormState(state({ eventType: "childcare" }), context)).toBeNull();
  });

  it("requires an assignment even with selected members or an all-day event", () => {
    expect(validateFormState(state({ calendarSourceId: BABYSITTER_CALENDAR, allDay: true, members: ["parent"] }), context)).toBe("Choose the assigned babysitter");
  });

  it("ignores a hidden empty caregiver assignment on other calendars", () => {
    expect(validateFormState(state({ members: ["parent"], babysitter: { kind: "other", name: "" } }), context)).toBeNull();
  });

  it("submits preserved caregiver values only to the Babysitter calendar", () => {
    const form = state({ members: ["parent"], babysitter: { kind: "caregiver", family_member_id: CAREGIVER } });
    expect(draftFromFormState(form, FAMILY_CALENDAR, BABYSITTER_CALENDAR)).not.toHaveProperty("babysitter_assignment");
    expect(draftFromFormState({ ...form, calendarSourceId: BABYSITTER_CALENDAR }, FAMILY_CALENDAR, BABYSITTER_CALENDAR).babysitter_assignment).toEqual(form.babysitter);
    expect(form.babysitter).toEqual({ kind: "caregiver", family_member_id: CAREGIVER });
  });
});

describe("syncShiftAssignment", () => {
  // Minimal fake db covering the queries syncShiftAssignment makes.
  function fakeDb(inserted: unknown[]) {
    return {
      from(table: string) {
        if (table === "families") {
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => ({
                  data: { babysitter_calendar_source_id: BABYSITTER_CALENDAR },
                  error: null,
                }),
              }),
            }),
          };
        }
        if (table === "family_members") {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({
                    data: { id: CAREGIVER, role: "caregiver", active: true, removed_at: null },
                    error: null,
                  }),
                }),
              }),
            }),
          };
        }
        if (table === "babysitter_access_profiles") {
          return {
            select: () => ({
              eq: () => ({ eq: () => ({ limit: async () => ({ data: [], error: null }) }) }),
            }),
          };
        }
        // babysitter_shifts
        return {
          delete: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
          insert: async (row: unknown) => {
            inserted.push(row);
            return { error: null };
          },
        };
      },
    };
  }

  it("stores the assigned caregiver for an all-day Babysitter calendar event", async () => {
    const inserted: unknown[] = [];
    await syncShiftAssignment(fakeDb(inserted) as never, "family-1", "event-1", {
      calendar_source_id: BABYSITTER_CALENDAR,
      all_day: true,
      babysitter_assignment: { kind: "caregiver", family_member_id: CAREGIVER },
    });
    expect(inserted).toEqual([
      {
        family_id: "family-1",
        event_id: "event-1",
        assignment: "caregiver",
        family_user_id: null,
        assignee_name: null,
        assignee_member_id: CAREGIVER,
      },
    ]);
  });
});
