import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import type { CalendarEvent, Occurrence } from "../src/lib/family-data";
import type { EventDraft, useCalendar } from "../src/lib/calendar-store";

const harness = vi.hoisted(() => ({ data: {} as Record<string, unknown>, save: vi.fn(), refresh: vi.fn() }));
vi.mock("react", async original => ({
  ...await original<typeof import("react")>(),
  useEffect: vi.fn(),
  useState: (initial: unknown) => [typeof initial === "function" ? initial() : initial, vi.fn()],
}));
vi.mock("@tanstack/react-query", () => ({ useQuery: () => ({ data: harness.data }), useQueryClient: () => ({}) }));
vi.mock("@tanstack/react-start", () => ({ useServerFn: (fn: unknown) => fn }));
vi.mock("../src/lib/caregiver-events.functions", () => ({ getCaregiverEventForm: vi.fn(), saveCaregiverCalendarEvent: harness.save }));
vi.mock("../src/lib/auth-guard", () => ({ getVerifiedMembership: () => ({ userId: "caregiver" }) }));
vi.mock("../src/lib/calendar-store", () => ({ CalendarStoreAdapter: () => null, useCalendar: () => ({}), invalidateTimesheetQueries: vi.fn() }));
vi.mock("../src/components/AddEventDialog", () => ({ EventComposerContent: () => null }));
vi.mock("../src/components/EventDetailsDialog", () => ({ EventDetailsDialog: () => null }));
vi.mock("../src/components/EventForm", () => ({ emptyFormState: () => ({ date: "2026-11-30" }) }));

import { ConnectedCaregiverEventEditor } from "../src/components/ConnectedCaregiverEventEditor";

const master: CalendarEvent = {
  id: "series", family_id: "family", calendar_source_id: "calendar", display_mode: "events", read_only: false,
  title: "Persisted series title", notes: "Persisted notes", start_at: "2026-11-23T17:00:00Z", end_at: "2026-11-23T19:00:00Z",
  all_day: false, location: null, event_type: "other", recurrence_rule: "FREQ=WEEKLY;BYDAY=MO", recurrence_until: null,
  excluded_dates: [], category_id: null, external_event_id: null, external_recurring_event_id: null,
  participants: [], member_ids: [], needs_family_assignment: false,
};

function editor(event: CalendarEvent) {
  harness.data = { family: { id: "family" }, timezone: "America/Los_Angeles", events: [{ ...master, id: "unrelated" }, event], members: [], sources: [], categories: [] };
  const selected: Occurrence = { key: `${event.id}-2026-11-30`, event: { ...event, title: "Stale title", notes: "Stale notes" },
    start: new Date("2026-11-30T17:00:00Z"), end: new Date("2026-11-30T19:00:00Z"), member_ids: [] };
  const element = ConnectedCaregiverEventEditor({ userId: "caregiver", state: { familyId: "family", date: selected.start, occurrence: selected },
    households: [], close: vi.fn(), refresh: harness.refresh }) as ReactElement<{ value: ReturnType<typeof useCalendar> }>;
  const store = element.props.value;
  if (!store?.activeOccurrence) throw new Error("Expected resolved occurrence in the shared editor");
  return { store, occurrence: store.activeOccurrence };
}

describe("connected caregiver recurring editor", () => {
  beforeEach(() => { harness.save.mockReset().mockResolvedValue({ event_id: "detached", google_sync: "unlinked" }); harness.refresh.mockReset(); });

  it.each(["master", "slice"])("keeps the selected occurrence and targets only that occurrence for a %s", async representation => {
    const event = representation === "master" ? master : { ...master, id: "series::2026-11-30", recurrence_rule: null,
      caregiver_event_id: "series", caregiver_occurrence_day: "2026-11-30", caregiver_single_occurrence: true,
      title: "Persisted occurrence title", notes: "Persisted occurrence notes", start_at: "2026-11-30T17:00:00Z", end_at: "2026-11-30T19:00:00Z" };
    const { store, occurrence } = editor(event);
    expect(occurrence.event.id).toBe(event.id);
    expect(occurrence.event.title).toBe(event.title);
    expect(occurrence.event.notes).toBe(event.notes);
    expect(occurrence.start.getTime()).toBe(Date.parse("2026-11-30T17:00:00Z"));
    expect(occurrence.end.getTime()).toBe(Date.parse("2026-11-30T19:00:00Z"));
    expect(occurrence.start.getHours()).toBe(9);
    const draft: EventDraft = { ...event, title: "Edited occurrence", notes: "Edited occurrence notes", start_at: "2026-11-30T18:00:00Z", end_at: "2026-11-30T20:00:00Z", member_weekdays: {} };
    const before = JSON.stringify(event);
    await store.updateEvent(occurrence, draft, "this");
    expect(harness.save).toHaveBeenCalledExactlyOnceWith({ data: {
      family_id: "family", event_id: "series", occurrence_day: "2026-11-30", scope: "this", input: draft, delete: false,
    } });
    expect(JSON.stringify(event)).toBe(before);
    harness.save.mockClear();
    await store.deleteEvent(occurrence, "this");
    expect(harness.save).toHaveBeenCalledExactlyOnceWith({ data: {
      family_id: "family", event_id: "series", occurrence_day: "2026-11-30", scope: "this", input: null, delete: true,
    } });
    expect(JSON.stringify(event)).toBe(before);
  });

  it("retains occurrence-only mutation scope for caregiver slices even if a broader scope is requested", async () => {
    const { store, occurrence } = editor({ ...master, id: "series::2026-11-30", recurrence_rule: null,
      caregiver_event_id: "series", caregiver_occurrence_day: "2026-11-30", caregiver_single_occurrence: true });
    await store.deleteEvent(occurrence, "series");
    expect(harness.save).toHaveBeenCalledExactlyOnceWith({ data: {
      family_id: "family", event_id: "series", occurrence_day: "2026-11-30", scope: "this", input: null, delete: true,
    } });
  });
});