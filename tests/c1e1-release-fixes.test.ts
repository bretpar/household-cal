import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseTimeInput } from "@/components/TimeField";
import { caregiverTimesheetSearch, timesheetLinkFamily } from "@/lib/caregiver-timesheet-links";
import { timesheetEntryFullyPaid } from "@/lib/timesheets.functions";

const paidGuardSql = readFileSync(new URL("../drizzle/migrations/0088_protect_fully_paid_timesheet_entries.sql", import.meta.url), "utf8");

describe("desktop TimeField validation", () => {
  it.each(["9:07xyz", "9:07 AM junk", "21:30 trailing", "9:07:30"])("rejects the entire invalid string %s", value => {
    expect(parseTimeInput(value)).toBeNull();
  });
  it.each([
    ["9:07", "09:07"], ["9:07 AM", "09:07"], ["9:07 PM", "21:07"],
    ["21:30", "21:30"], ["930", "09:30"], ["9pm", "21:00"],
  ])("preserves supported input %s", (value, normalized) => {
    expect(parseTimeInput(value)).toBe(normalized);
  });
});

describe("Log Hours targeting", () => {
  it("preserves every exact shift parameter", () => {
    expect(caregiverTimesheetSearch({ family_id: "household-a", client_id: "private-a", period: "2026-12-01", log_shift: "shift-a", log_date: "2026-12-08" })).toEqual({
      family_id: "household-a", client_id: "private-a", period: "2026-12-01", log_shift: "shift-a", log_date: "2026-12-08",
    });
  });
  it("selects the exact private client in a mixed-role account", () => {
    expect(timesheetLinkFamily({ client_id: "private-a", log_shift: "shift-a", log_date: "2026-12-08" }, [{ family_id: "household-a" }], [{ id: "private-a" }])).toBe("private-a");
  });
  it("never falls back to an unrelated family for a malformed targeted link", () => {
    expect(timesheetLinkFamily({ log_shift: "shift-a", log_date: "2026-12-08" }, [{ family_id: "household-a" }], [{ id: "private-a" }])).toBe("");
  });
});

describe("fully paid Timesheet protection", () => {
  const entry = { actual_start: "2026-12-08T09:00:00Z", actual_end: "2026-12-08T17:00:00Z" };
  it("locks fully paid entries", () => expect(timesheetEntryFullyPaid({ ...entry, paid_hours: 8 })).toBe(true));
  it("keeps partially paid entries editable", () => expect(timesheetEntryFullyPaid({ ...entry, paid_hours: 4 })).toBe(false));
  it("keeps an explicitly recorded zero payment editable", () => expect(timesheetEntryFullyPaid({ ...entry, paid_hours: 0 })).toBe(false));
  it("enforces the rule in both the caregiver save RPC and direct-write trigger", () => {
    expect(paidGuardSql).toContain("CREATE OR REPLACE FUNCTION public.save_timesheet_entry_atomic");
    expect(paidGuardSql).toContain("CREATE OR REPLACE FUNCTION public.guard_timesheet_entry_write");
    expect(paidGuardSql.match(/Fully paid entries can''t be changed by caregivers/g)).toHaveLength(3);
    expect(paidGuardSql).toContain("NEW.owner_edited_at IS DISTINCT FROM OLD.owner_edited_at");
  });
});
