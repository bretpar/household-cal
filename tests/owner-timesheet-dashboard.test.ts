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

describe("current pay period classification", () => {
  const today = "2026-12-16";
  const period = (period_start: string, period_end: string) => ({ period_start, period_end });

  it("treats only the period containing today as current", async () => {
    const { periodIsCurrent } = await import("@/lib/timesheet-periods");
    expect(periodIsCurrent(period("2026-12-12", "2026-12-25"), today)).toBe(true);
    expect(periodIsCurrent(period("2026-12-12", "2026-12-16"), today)).toBe(true);
    expect(periodIsCurrent(period("2026-12-16", "2026-12-29"), today)).toBe(true);
    // historical period: ended before today
    expect(periodIsCurrent(period("2026-11-28", "2026-12-11"), today)).toBe(false);
    // future draft: has not started yet
    expect(periodIsCurrent(period("2026-12-26", "2027-01-08"), today)).toBe(false);
  });

  it("keeps the real current period featured when it is flagged for correction", () => {
    const grouped = groupOwnerTimesheets([sheet("current", "needs_correction", true), sheet("past", "needs_correction")]);
    expect(grouped.current.map((item) => item.id)).toEqual(["current"]);
    expect(grouped.open.map((item) => item.id)).toEqual(["past"]);
  });

  it("never features a future or historical draft as the current period", () => {
    const grouped = groupOwnerTimesheets([sheet("future", "draft", false), sheet("current", "draft", true), sheet("old", "draft", false)]);
    expect(grouped.current.map((item) => item.id)).toEqual(["current"]);
  });

  it("does not feature a finalized sheet for the current period as an editable current card", () => {
    const grouped = groupOwnerTimesheets([sheet("submitted-now", "submitted", true), sheet("approved-now", "approved", true)]);
    expect(grouped.current).toEqual([]);
    expect(grouped.open.map((item) => item.id)).toEqual(["submitted-now"]);
    expect(grouped.history.map((item) => item.id)).toEqual(["approved-now"]);
  });
});

describe("pay period headings", () => {
  it("labels only the period containing today as current", async () => {
    const { payPeriodHeading } = await import("@/lib/timesheet-periods");
    expect(payPeriodHeading({ is_current: true })).toBe("Current pay period");
    expect(payPeriodHeading({ is_current: false })).toBe("Past pay period");
    expect(payPeriodHeading({})).toBe("Past pay period");
    expect(payPeriodHeading({ is_current: false, upcoming: true })).toBe("Upcoming pay period");
  });
});

describe("paid summary", () => {
  const entry = (paid_hours: number | null, schedule_conflict_reason: string | null = null, flagged = false) =>
    ({ paid_hours, schedule_conflict_reason, schedule_conflict_at: flagged ? "2026-12-16T01:58:29Z" : null });

  it("subtracts only payments on entries that count toward actual hours", async () => {
    const { paidSummaryTotals } = await import("@/lib/timesheets.functions");
    // Counted: 10 h worked with 4 h paid. A moved (uncounted) entry carries 9.5 h paid.
    const summary = paidSummaryTotals([entry(4), entry(null), entry(9.5, "moved", true)], 10);
    expect(summary).toEqual({ show: true, paid: 4, remaining: 6, conflictPaid: 9.5 });
  });

  it("discloses a conflict payment even when no counted entry is paid", async () => {
    const { paidSummaryTotals } = await import("@/lib/timesheets.functions");
    expect(paidSummaryTotals([entry(null), entry(3, "duplicate_of_finalized", true)], 8)).toEqual({ show: true, paid: 0, remaining: 8, conflictPaid: 3 });
  });

  it("keeps suspected duplicates counted and ignores removed shifts", async () => {
    const { paidSummaryTotals } = await import("@/lib/timesheets.functions");
    expect(paidSummaryTotals([entry(2, "suspected_duplicate", true), entry(5, "excluded")], 8)).toEqual({ show: true, paid: 2, remaining: 6, conflictPaid: 0 });
    expect(paidSummaryTotals([entry(null), entry(null, "moved", true)], 8).show).toBe(false);
  });
});


describe("schedule-conflict wording", () => {
  it("treats a never-submitted flagged sheet as a schedule conflict, not a family correction", async () => {
    const { flaggedByScheduleConflict } = await import("@/lib/timesheet-periods");
    expect(flaggedByScheduleConflict({ status: "needs_correction", submitted_at: null })).toBe(true);
    expect(flaggedByScheduleConflict({ status: "needs_correction" })).toBe(true);
    expect(flaggedByScheduleConflict({ status: "needs_correction", submitted_at: "2026-12-10T00:00:00Z" })).toBe(false);
    expect(flaggedByScheduleConflict({ status: "draft", submitted_at: null })).toBe(false);
  });
});

describe("Sick Time and PTO totals", () => {
  const entry = (hours: number, extra: Record<string, unknown> = {}) => ({
    actual_start: "2026-12-16T15:00:00Z", actual_end: new Date(Date.parse("2026-12-16T15:00:00Z") + hours * 3_600_000).toISOString(), ...extra,
  });
  it("totals worked, sick, PTO and payable hours over counted shifts only", async () => {
    const { timesheetHourTotals } = await import("@/lib/timesheets.functions");
    expect(timesheetHourTotals([entry(5, { sick_hours: 3 }), entry(0, { pto_hours: 8 }), entry(8),
      entry(4, { sick_hours: 4, schedule_conflict_reason: "excluded" }), entry(4, { pto_hours: 2, schedule_conflict_at: "2026-12-16T00:00:00Z", schedule_conflict_reason: "moved" })]))
      .toEqual({ worked: 13, sick: 3, pto: 8, payable: 24, hasLeave: true });
    expect(timesheetHourTotals([entry(8)])).toMatchObject({ worked: 8, payable: 8, hasLeave: false });
  });
  it("measures fully paid and remaining unpaid against payable hours", async () => {
    const { timesheetEntryFullyPaid, paidSummaryTotals } = await import("@/lib/timesheets.functions");
    expect(timesheetEntryFullyPaid(entry(5, { sick_hours: 3, paid_hours: 5 }))).toBe(false);
    expect(timesheetEntryFullyPaid(entry(5, { sick_hours: 3, paid_hours: 8 }))).toBe(true);
    expect(timesheetEntryFullyPaid(entry(0, { pto_hours: 8, paid_hours: 8 }))).toBe(true);
    expect(timesheetEntryFullyPaid(entry(5, { paid_hours: 5 }))).toBe(true);
    expect(paidSummaryTotals([{ paid_hours: 5, sick_hours: 3 }, { paid_hours: null, pto_hours: 8 }], 5)).toMatchObject({ paid: 5, remaining: 11 });
  });
});
