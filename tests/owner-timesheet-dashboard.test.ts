import { describe, expect, it } from "vitest";
import { groupOwnerTimesheets, ownerActualHoursLabel, ownerActualHoursRecorded, ownerActualSummary } from "@/components/owner-timesheet-dashboard";
import type { TimesheetStatus } from "@/lib/timesheet-periods";

const sheet = (id: string, status: TimesheetStatus, is_current = false) => ({ id, status, is_current });

describe("owner open timesheets", () => {
  it("prioritizes cards awaiting owner review over corrections and unsubmitted cards", () => {
    const { open } = groupOwnerTimesheets([
      sheet("correction", "needs_correction"), sheet("draft", "draft"),
      sheet("review", "submitted"), sheet("resubmitted", "submitted"),
    ]);
    expect(open.map((item) => item.id)).toEqual(["review", "resubmitted", "correction", "draft"]);
  });

  it("keeps a historical card open through submission, correction and resubmission until approval", () => {
    for (const status of ["draft", "submitted", "needs_correction", "submitted"] as const) {
      expect(groupOwnerTimesheets([sheet("past", status)]).open.map((item) => item.id)).toEqual(["past"]);
    }
    const approved = groupOwnerTimesheets([sheet("past", "approved")]);
    expect(approved.open).toEqual([]);
    expect(approved.history.map((item) => item.id)).toEqual(["past"]);
  });

  it("does not duplicate current-period summary cards in the open list", () => {
    const grouped = groupOwnerTimesheets([sheet("current", "draft", true), sheet("past", "draft")]);
    expect(grouped.current.map((item) => item.id)).toEqual(["current"]);
    expect(grouped.open.map((item) => item.id)).toEqual(["past"]);
  });

  it("retains closed cards in read-only history", () => {
    const grouped = groupOwnerTimesheets([sheet("closed", "closed")]);
    expect(grouped.open).toEqual([]);
    expect(grouped.history.map((item) => item.id)).toEqual(["closed"]);
  });
});

describe("owner actual-hours display", () => {
  const unconfirmed = { actual_time_confirmed: false, owner_edited_at: null, is_manual: false };

  it("shows Not recorded instead of seven mirrored scheduled hours on a closed unsubmitted card", () => {
    expect(ownerActualHoursRecorded("closed", [unconfirmed])).toBe(false);
    expect(ownerActualHoursLabel("closed", [unconfirmed], 7)).toBe("Not recorded");
  });

  it("preserves a legitimate confirmed zero-hour entry", () => {
    const confirmedZero = { ...unconfirmed, actual_time_confirmed: true };
    expect(ownerActualHoursRecorded("closed", [confirmedZero])).toBe(true);
    expect(ownerActualHoursLabel("closed", [confirmedZero], 0)).toBe("0 h");
  });

  it("preserves confirmed and approved historical actual hours", () => {
    expect(ownerActualHoursLabel("closed", [{ ...unconfirmed, owner_edited_at: "2026-12-01T00:00:00Z" }], 6.5)).toBe("6.5 h");
    expect(ownerActualHoursLabel("approved", [unconfirmed], 7)).toBe("7 h");
  });
});

describe("owner mixed recorded/unrecorded actual hours (History and Review)", () => {
  type E = { actual_time_confirmed: boolean; owner_edited_at: string | null; is_manual: boolean; hours: number };
  const unconfirmed7: E = { actual_time_confirmed: false, owner_edited_at: null, is_manual: false, hours: 7 };
  const manual4: E = { actual_time_confirmed: false, owner_edited_at: null, is_manual: true, hours: 4 };
  const hours = (e: E) => e.hours;

  it("counts only the 4 recorded hours, never 11, and flags the card as partial", () => {
    const summary = ownerActualSummary("closed", [unconfirmed7, manual4], hours);
    expect(summary.total).toBe(4);
    expect(summary.state).toBe("partial");
    expect(summary.label).toBe("4 h");
  });

  it("shows Not recorded when no entry is recorded", () => {
    const summary = ownerActualSummary("closed", [unconfirmed7], hours);
    expect(summary.state).toBe("none");
    expect(summary.label).toBe("Not recorded");
  });

  it("counts everything once the caregiver submitted", () => {
    const summary = ownerActualSummary("submitted", [unconfirmed7, manual4], hours);
    expect(summary).toMatchObject({ total: 11, state: "full", label: "11 h" });
  });
});
