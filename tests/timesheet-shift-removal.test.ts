import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { runShiftRemoval } from "../src/components/TimesheetShiftCards";
import { countedNotificationEntries } from "../src/lib/timesheet-notify.server";

const persistenceSql = readFileSync(new URL("../drizzle/migrations/0083_preserve_timesheet_removal_snapshots_and_exclusions.sql", import.meta.url), "utf8");
const combinedSql = readFileSync(new URL("../drizzle/migrations/0082_atomic_calendar_timesheet_shift_removal.sql", import.meta.url), "utf8");

describe("calendar and timesheet shift removal", () => {
  it("uses only the combined operation, with no second timesheet write after a failure", async () => {
    const removeEverywhere = vi.fn(async () => { throw new Error("transaction rolled back"); });
    const removeFromTimesheet = vi.fn(async () => {});

    await expect(runShiftRemoval("calendar", removeEverywhere, removeFromTimesheet)).rejects.toThrow("transaction rolled back");
    expect(removeEverywhere).toHaveBeenCalledOnce();
    expect(removeFromTimesheet).not.toHaveBeenCalled();
  });

  it("keeps timesheet-only removal independent of the calendar operation", async () => {
    const removeEverywhere = vi.fn(async () => {});
    const removeFromTimesheet = vi.fn(async () => {});

    await runShiftRemoval("timesheet", removeEverywhere, removeFromTimesheet);
    expect(removeFromTimesheet).toHaveBeenCalledOnce();
    expect(removeEverywhere).not.toHaveBeenCalled();
  });

  it("refreshes the submitted snapshot used by review, history and subsequent approval", () => {
    expect(persistenceSql).toContain("IF t.status='submitted' THEN");
    expect(persistenceSql).toContain("UPDATE public.timesheets SET snapshot=jsonb_set");
    expect(persistenceSql.indexOf("IF coalesce(e.paid_hours,0) > 0")).toBeLessThan(persistenceSql.indexOf("IF t.status='submitted' THEN"));
  });

  it("checks the protected timesheet entry before any calendar deletion", () => {
    expect(persistenceSql).toContain("Paid shifts can''t be removed");
    expect(combinedSql.indexOf("PERFORM public.remove_timesheet_entry_atomic")).toBeGreaterThan(-1);
    expect(combinedSql.indexOf("PERFORM public.remove_timesheet_entry_atomic")).toBeLessThan(combinedSql.indexOf("DELETE FROM public.events"));
    expect(combinedSql.indexOf("PERFORM public.remove_timesheet_entry_atomic")).toBeLessThan(combinedSql.indexOf("PERFORM public.merge_event_exclusions_atomic"));
  });

  it("preserves exclusions when an occurrence disappears and later returns", () => {
    expect(persistenceSql).toContain("AND entry_row.schedule_conflict_reason IS DISTINCT FROM 'excluded'");
    expect(persistenceSql).toContain("AND x.schedule_conflict_reason IS DISTINCT FROM 'excluded'");
    expect(persistenceSql).toContain("WHEN x.schedule_conflict_reason IN ('acknowledged','excluded') THEN x.schedule_conflict_reason");
  });

  it("excludes removed shifts from approval and ready notification totals", () => {
    const entries = [
      { id: "kept", schedule_conflict_at: null, schedule_conflict_reason: null },
      { id: "removed", schedule_conflict_at: null, schedule_conflict_reason: "excluded" },
      { id: "moved", schedule_conflict_at: "2026-12-01T00:00:00Z", schedule_conflict_reason: "moved" },
    ];
    expect(countedNotificationEntries(entries).map(e => e.id)).toEqual(["kept"]);
  });
});
