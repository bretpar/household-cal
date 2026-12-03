import { describe, expect, it, vi } from "vitest";
import { runShiftRemoval } from "../src/components/TimesheetShiftCards";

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
});
