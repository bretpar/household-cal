import { describe, expect, it } from "vitest";
import { caregiverTimesheetSearch, timesheetEmailUrl, timesheetLinkFamily, timesheetPeriodOffset } from "../src/lib/caregiver-timesheet-links";
import { filterCaregiverFamilies } from "../src/lib/caregiver-family-filter";

const households = [{ family_id: "family-a" }, { family_id: "family-b" }];
const contacts = [{ id: "private-a" }];
describe("caregiver timesheet deep links", () => {
  it("preserves a legacy pay period through the redirect search adapter", () => {
    expect(caregiverTimesheetSearch({ period: "2026-11-02" })).toEqual({ period: "2026-11-02" });
  });
  it("includes explicit household and period in new email links", () => {
    const url = new URL(timesheetEmailUrl("family-b", "2026-11-02"));
    expect(url.pathname).toBe("/caregiver/timesheets");
    expect(caregiverTimesheetSearch(Object.fromEntries(url.searchParams))).toEqual({ family_id: "family-b", period: "2026-11-02" });
  });
  it("selects the explicitly linked authorized household, not the first family", () => {
    expect(timesheetLinkFamily({ family_id: "family-b", period: "2026-11-02" }, households, contacts)).toBe("household:family-b");
  });
  it("does not silently select an ambiguous legacy household or private contact", () => {
    expect(timesheetLinkFamily({ period: "2026-11-02" }, households, contacts)).toBe("");
    expect(timesheetLinkFamily({ period: "2026-11-02" }, [], contacts)).toBe("");
  });
  it("resolves an unambiguous legacy link without relying on active household", () => {
    expect(timesheetLinkFamily({ period: "2026-11-02" }, [households[1]].filter((h): h is { family_id: string } => Boolean(h)), contacts)).toBe("household:family-b");
  });
  it("does not fall back when the explicit household is unavailable", () => {
    expect(timesheetLinkFamily({ family_id: "unrelated" }, households, contacts)).toBe("");
  });
  it("honors the exact requested weekly period, including older history", () => {
    const settings = { frequency: "weekly" as const, anchor_date: "2026-01-05", semimonthly_first_end: 15 };
    expect(timesheetPeriodOffset(settings, "2026-11-29", "2026-11-02")).toBe(-3);
    expect(timesheetPeriodOffset(settings, "2026-11-29", "2025-01-06")).toBe(-98);
  });
  it("rejects a non-period date instead of substituting the current period", () => {
    expect(timesheetPeriodOffset({ frequency: "weekly", anchor_date: "2026-01-05", semimonthly_first_end: 15 }, "2026-11-29", "2026-11-03")).toBeNull();
  });
  it("honors household monthly and twice-monthly period boundaries", () => {
    expect(timesheetPeriodOffset({ frequency: "monthly", anchor_date: "2026-01-05", semimonthly_first_end: 15 }, "2026-11-29", "2026-10-01")).toBe(-1);
    expect(timesheetPeriodOffset({ frequency: "semimonthly", anchor_date: "2026-01-05", semimonthly_first_end: 15 }, "2026-11-29", "2026-11-01")).toBe(-1);
  });
});

describe("shared unified family calendar filter", () => {
  const events = [
    { id: "connected-a", category_id: "household:family-a", read_only: true },
    { id: "connected-b", category_id: "household:family-b", read_only: false },
    { id: "private", category_id: "private-a", read_only: false },
  ];
  it("defaults to All Families without altering authorized events or read-only flags", () => {
    expect(filterCaregiverFamilies(events, null)).toBe(events);
  });
  it("filters connected households for invited-only caregivers", () => {
    expect(filterCaregiverFamilies(events.slice(0, 2), "household:family-a")).toEqual([events[0]]);
  });
  it("filters independent contacts alongside connected households", () => {
    expect(filterCaregiverFamilies(events, "private-a")).toEqual([events[2]]);
  });
  it("never expands visibility when an unavailable family is selected", () => {
    expect(filterCaregiverFamilies(events, "hidden-family")).toEqual([]);
  });
});