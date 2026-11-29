import { describe, expect, it } from "vitest";
import { assertCaregiverDateScope, caregiverEventDays, caregiverWritableSource } from "../src/lib/caregiver-event-permissions";
import { draftFromFormState, emptyFormState, validateFormState } from "../src/components/EventForm";

describe("household caregiver event capabilities", () => {
  it("allows active permitted OFC and Google event destinations, never subscriptions", () => {
    expect(caregiverWritableSource({ active: true, provider: "local", calendar_kind: "household_default", display_mode: "events" })).toBe(true);
    expect(caregiverWritableSource({ active: true, provider: "google", display_mode: "events" })).toBe(true);
    expect(caregiverWritableSource({ active: true, provider: "ics", display_mode: "events" })).toBe(false);
  });
  it("keeps hidden legacy, disabled and coverage calendars nonwritable", () => {
    expect(caregiverWritableSource({ active: true, provider: "local", calendar_kind: "legacy_internal", display_mode: "events" })).toBe(false);
    expect(caregiverWritableSource({ active: false, provider: "google", display_mode: "events" })).toBe(false);
    expect(caregiverWritableSource({ active: true, provider: "google", display_mode: "coverage_background" })).toBe(false);
  });
  it("requires every touched household-local day, including overnight continuations", () => {
    const days = caregiverEventDays({ start_at: "2026-11-09T07:00:00Z", end_at: "2026-11-09T10:00:00Z", all_day: false }, "America/Los_Angeles");
    expect(days).toEqual(["2026-11-08", "2026-11-09"]);
    expect(() => assertCaregiverDateScope(true, new Set(["2026-11-08"]), days, "this", false, false)).toThrow("authorized shift dates");
  });
  it("permits a single recurring occurrence without authorizing its whole series", () => {
    expect(() => assertCaregiverDateScope(true, new Set(["2026-11-08"]), ["2026-11-08"], "this", true, false)).not.toThrow();
    expect(() => assertCaregiverDateScope(true, new Set(["2026-11-08"]), ["2026-11-08"], "series", true, false)).toThrow("not whole series");
    expect(() => assertCaregiverDateScope(true, new Set(["2026-11-08"]), ["2026-11-08"], "future", true, false)).toThrow("not whole series");
  });
  it("prevents restricted recurring creation from generating unauthorized future dates", () => {
    expect(() => assertCaregiverDateScope(true, new Set(["2026-11-08"]), ["2026-11-08"], "this", false, true)).toThrow("not whole series");
  });
  it("retains authorized unrestricted recurrence operations", () => {
    expect(() => assertCaregiverDateScope(false, new Set(), ["2026-11-08"], "series", true, true)).not.toThrow();
  });
  it("uses end-exclusive boundaries on the 25-hour DST fold date", () => {
    expect(caregiverEventDays({ start_at: "2026-11-01T07:00:00Z", end_at: "2026-11-02T08:00:00Z", all_day: false }, "America/Los_Angeles")).toEqual(["2026-11-01"]);
  });
  it("preserves the exact second repeated-hour instant in a connected event editor", () => {
    const state = { ...emptyFormState(new Date("2026-11-01T12:00:00Z")), timezone: "America/Los_Angeles", title: "Own shift", eventType: "childcare" as const, date: "2026-11-01", endDate: "2026-11-01", startTime: "01:30", endTime: "02:30", startInstant: "2026-11-01T09:30:17Z", endInstant: "2026-11-01T10:30:17Z" };
    expect(validateFormState(state)).toBeNull();
    expect(draftFromFormState(state).start_at).toBe("2026-11-01T09:30:17Z");
    expect(draftFromFormState(state).end_at).toBe("2026-11-01T10:30:17Z");
  });
  it("requires explicit resolution when changing to an ambiguous repeated hour", () => {
    const state = { ...emptyFormState(new Date("2026-11-01T12:00:00Z")), timezone: "America/Los_Angeles", title: "Own shift", eventType: "childcare" as const, date: "2026-11-01", endDate: "2026-11-01", startTime: "01:30", endTime: "02:30" };
    expect(validateFormState(state)).toContain("first or second occurrence");
    expect(() => draftFromFormState(state)).toThrow("first or second occurrence");
  });
});