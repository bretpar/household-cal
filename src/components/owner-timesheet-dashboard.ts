import type { TimesheetStatus } from "@/lib/timesheet-periods";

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