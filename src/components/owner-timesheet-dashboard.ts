import type { TimesheetStatus } from "@/lib/timesheet-periods";
import { formatDisplayHours } from "@/lib/timesheet-periods";
import type { TimesheetEntry } from "@/lib/timesheets.functions";

type ActualEntry = Pick<TimesheetEntry, "actual_time_confirmed" | "owner_edited_at" | "is_manual">;

/** Closing an unsubmitted card does not confirm the scheduled times mirrored into Actual. */
export function ownerActualHoursRecorded(status: TimesheetStatus, entries: readonly ActualEntry[]) {
  return entries.length > 0 && (status === "submitted" || status === "approved"
    || entries.some((entry) => entry.actual_time_confirmed || !!entry.owner_edited_at || entry.is_manual));
}

export function ownerActualHoursLabel(status: TimesheetStatus, entries: readonly ActualEntry[], actualHours: number) {
  return ownerActualHoursRecorded(status, entries) ? formatDisplayHours(actualHours) : "Not recorded";
}

type DashboardSheet = { status: TimesheetStatus; is_current?: boolean };

/** Display grouping only; server-provided statuses and permissions stay unchanged. */
export function groupOwnerTimesheets<T extends DashboardSheet>(sheets: readonly T[]) {
  const current = sheets.filter((sheet) => sheet.status === "draft" && !!sheet.is_current);
  const history = sheets.filter((sheet) => sheet.status === "approved" || sheet.status === "closed");
  const open = sheets.filter((sheet) => !current.includes(sheet) && !history.includes(sheet));
  // Stable ordering preserves the existing period order within each priority.
  open.sort((a, b) => Number(b.status === "submitted") - Number(a.status === "submitted"));
  return { current, open, history };
}

export const OWNER_TIMESHEET_STATUS: Record<TimesheetStatus, string> = {
  draft: "Awaiting submission",
  submitted: "Awaiting your review",
  needs_correction: "Awaiting caregiver correction",
  approved: "Approved",
  closed: "Closed",
};