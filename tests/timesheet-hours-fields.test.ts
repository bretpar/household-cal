import { describe, expect, it } from "vitest";
import { additionalHoursPopulated, editHourTotals } from "@/components/TimesheetHoursFields";

describe("Edit Hours additional options", () => {
  it("starts collapsed with empty or zero leave and no notes", () => {
    expect(additionalHoursPopulated("", "", false, "")).toBe(false);
    expect(additionalHoursPopulated("0", "0", false, "  ")).toBe(false);
  });
  it("expands for either leave type, full-day leave or populated notes", () => {
    expect(additionalHoursPopulated("2", "", false, "")).toBe(true);
    expect(additionalHoursPopulated("", "1.5", false, "")).toBe(true);
    expect(additionalHoursPopulated("", "", true, "")).toBe(true);
    expect(additionalHoursPopulated("", "", false, "Stayed late")).toBe(true);
  });
});

describe("consolidated live Edit Hours totals", () => {
  it("adds partial-day Sick Time and PTO without changing worked hours", () => {
    expect(editHourTotals(6.5, "2", "1.5")).toEqual({ worked: 6.5, sick: 2, pto: 1.5, payable: 10 });
  });
  it("shows zero worked hours for full-day leave", () => {
    expect(editHourTotals(0, "", "8")).toEqual({ worked: 0, sick: 0, pto: 8, payable: 8 });
  });
  it("never puts invalid unsaved leave into payable totals", () => {
    expect(editHourTotals(4, "invalid", "-2")).toEqual({ worked: 4, sick: 0, pto: 0, payable: 4 });
  });
});