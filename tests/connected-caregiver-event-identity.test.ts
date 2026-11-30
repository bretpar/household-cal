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

  it("resolves recurring events by the exact event and occurrence day", () => {
    const otherDay = event({ id: "series::2026-11-29", caregiver_event_id: "series", caregiver_occurrence_day: "2026-11-29", caregiver_single_occurrence: true });
    const intended = event({ id: "series::2026-11-30", caregiver_event_id: "series", caregiver_occurrence_day: "2026-11-30", caregiver_single_occurrence: true });
    expect(resolveConnectedCaregiverEvent([otherDay, intended], intended)).toBe(intended);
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
