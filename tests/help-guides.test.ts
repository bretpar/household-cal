import { describe, expect, it } from "vitest";
import { helpGuidesFor } from "@/lib/help-guides";

describe("Help & Guides", () => {
  it("gives owners Timesheets, Schedule Builder and Recurring Activities guides", () => {
    expect(helpGuidesFor("owner").map((guide) => guide.id)).toEqual([
      "timesheets", "schedule-builder", "recurring-activities",
    ]);
  });

  it("limits connected and independent caregivers to their applicable Timesheets workflow", () => {
    for (const audience of ["connected", "independent", "both"] as const) {
      expect(helpGuidesFor(audience).map((guide) => guide.id)).toEqual(["timesheets"]);
    }
    expect(helpGuidesFor("connected")[0]?.steps.join(" ")).toContain("Submit the timesheet");
    expect(helpGuidesFor("independent")[0]?.steps.join(" ")).toContain("share its PDF");
  });
});
