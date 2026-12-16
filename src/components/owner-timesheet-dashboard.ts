import type { TimesheetStatus } from "@/lib/timesheet-periods";
import { formatDisplayHours } from "@/lib/timesheet-periods";
import type { TimesheetEntry } from "@/lib/timesheets.functions";

type ActualEntry = Pick<TimesheetEntry, "actual_time_confirmed" | "owner_edited_at" | "is_manual">;

/** Closing an unsubmitted card does not confirm the scheduled times mirrored into Actual. */
export function ownerActualHoursRecorded(status: TimesheetStatus, entries: readonly ActualEntry[]) {
  return entries.length > 0 && (status === "submitted" || status === "approved"
    || entries.some((entry) => entry.actual_time_confirmed || !!entry.owner_edited_at || entry.is_manual));
}

/** Per-entry recorded state; submitted/approved cards certify every entry. */
export function ownerEntryActualRecorded(status: TimesheetStatus, entry: ActualEntry) {
  return status === "submitted" || status === "approved" || entry.actual_time_confirmed || !!entry.owner_edited_at || entry.is_manual;
}

/** Recorded-only actual total; unconfirmed mirrored schedule times never count as actual. */
export function ownerActualSummary<E extends ActualEntry>(status: TimesheetStatus, entries: readonly E[], hours: (entry: E) => number) {
  const recorded = entries.filter((entry) => ownerEntryActualRecorded(status, entry));
  const total = recorded.reduce((n, entry) => n + hours(entry), 0);
  const state: "none" | "partial" | "full" = recorded.length === 0 ? "none" : recorded.length < entries.length ? "partial" : "full";
  return { total, state, label: state === "none" ? "Not recorded" : formatDisplayHours(total) };
}

export function ownerActualHoursLabel(status: TimesheetStatus, entries: readonly ActualEntry[], actualHours: number) {
  return ownerActualHoursRecorded(status, entries) ? formatDisplayHours(actualHours) : "Not recorded";
}

type DashboardSheet = { status: TimesheetStatus; is_current?: boolean };

/** Display grouping only; server-provided statuses and permissions stay unchanged. */
export function groupOwnerTimesheets<T extends DashboardSheet>(sheets: readonly T[]) {
  // The period containing today stays "current" while it is still editable, including after
  // it is flagged for correction; ended and future periods never qualify (is_current is server-set).
  const current = sheets.filter((sheet) => (sheet.status === "draft" || sheet.status === "needs_correction") && !!sheet.is_current);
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