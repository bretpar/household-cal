import { describe, expect, it } from "vitest";
import { resolveConnectedCaregiverEvent, type ConnectedCaregiverEventIdentity } from "../src/lib/connected-caregiver-event";

function event(overrides: Partial<ConnectedCaregiverEventIdentity> & { id: string }): ConnectedCaregiverEventIdentity {
  return { recurrence_rule: null, ...overrides };
}

describe("connected caregiver event identity", () => {
  it("selects a one-off by exact ID instead of matching missing metadata on an earlier event", () => {
    const unrelated = event({ id: "unrelated-recurring-activity", recurrence_rule: "FREQ=WEEKLY" });
    const intended = event({ id: "appointment" });
    expect(resolveConnectedCaregiverEvent([unrelated, intended], intended)).toBe(intended);
  });

  it("keeps exact one-off matching for secure household slices with only an event ID", () => {
    const intended = event({ id: "appointment", caregiver_event_id: "appointment" });
    expect(resolveConnectedCaregiverEvent([event({ id: "unrelated" }), intended], intended)).toBe(intended);
  });

  it("resolves recurring events by the exact event and occurrence day", () => {
    const otherDay = event({ id: "series::2026-11-29", caregiver_event_id: "series", caregiver_occurrence_day: "2026-11-29", caregiver_single_occurrence: true });
    const intended = event({ id: "series::2026-11-30", caregiver_event_id: "series", caregiver_occurrence_day: "2026-11-30", caregiver_single_occurrence: true });
    expect(resolveConnectedCaregiverEvent([otherDay, intended], intended)).toBe(intended);
  });

  it("resolves an ordinary recurring master by exact ID and selected occurrence date", () => {
    const unrelated = event({ id: "unrelated", recurrence_rule: "FREQ=WEEKLY" });
    const intended = event({ id: "series", recurrence_rule: "FREQ=WEEKLY" });
    expect(resolveConnectedCaregiverEvent([unrelated, intended], intended, "2026-11-30")).toBe(intended);
  });

  it.each([undefined, "", "2026-02-30", "not-a-date"])("rejects a raw master without a valid selected occurrence date: %s", day => {
    const selected = event({ id: "series", recurrence_rule: "FREQ=WEEKLY" });
    expect(resolveConnectedCaregiverEvent([selected], selected, day)).toBeNull();
  });

  it("rejects missing and duplicate exact master IDs", () => {
    const selected = event({ id: "series", recurrence_rule: "FREQ=WEEKLY" });
    expect(resolveConnectedCaregiverEvent([event({ id: "other", recurrence_rule: "FREQ=WEEKLY" })], selected, "2026-11-30")).toBeNull();
    expect(resolveConnectedCaregiverEvent([selected, { ...selected }], selected, "2026-11-30")).toBeNull();
  });

  it("does not reinterpret partial slice metadata as an ordinary master", () => {
    const selected = event({ id: "series", recurrence_rule: "FREQ=WEEKLY", caregiver_event_id: "series" });
    expect(resolveConnectedCaregiverEvent([selected], selected, "2026-11-30")).toBeNull();
  });

  it("does not fall back to a raw master for a missing slice", () => {
    const selected = event({ id: "series::2026-11-30", caregiver_event_id: "series", caregiver_occurrence_day: "2026-11-30", caregiver_single_occurrence: true });
    expect(resolveConnectedCaregiverEvent([event({ id: "series", recurrence_rule: "FREQ=WEEKLY" })], selected, "2026-11-30")).toBeNull();
  });

  it("fails closed for duplicate one-off IDs", () => {
    const selected = event({ id: "appointment" });
    expect(resolveConnectedCaregiverEvent([selected, { ...selected }], selected)).toBeNull();
  });

  it("does not compare missing occurrence metadata", () => {
    const unrelated = event({ id: "unrelated" });
    const selected = event({ id: "missing", caregiver_single_occurrence: true });
    expect(resolveConnectedCaregiverEvent([unrelated], selected)).toBeNull();
  });

  it.each(["2026-02-30", "not-a-date", ""])("rejects invalid occurrence day %s", day => {
    const selected = event({ id: "series::day", caregiver_event_id: "series", caregiver_occurrence_day: day });
    expect(resolveConnectedCaregiverEvent([selected], selected)).toBeNull();
  });

  it("fails closed when occurrence identity is ambiguous", () => {
    const selected = event({ id: "series::2026-11-30", caregiver_event_id: "series", caregiver_occurrence_day: "2026-11-30" });
    const duplicate = event({ id: "another-id", caregiver_event_id: "series", caregiver_occurrence_day: "2026-11-30" });
    expect(resolveConnectedCaregiverEvent([selected, duplicate], selected)).toBeNull();
  });
});
