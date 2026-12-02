import { describe, expect, it } from "vitest";
import { groupOwnerTimesheets } from "@/components/owner-timesheet-dashboard";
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