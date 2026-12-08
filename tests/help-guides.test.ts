import { describe, expect, it } from "vitest";
import { helpGuidesFor } from "@/lib/help-guides";

const text = (audience: Parameters<typeof helpGuidesFor>[0], device: "mobile" | "desktop" = "desktop") =>
  helpGuidesFor(audience, { device }).flatMap(guide => guide.slides).map(slide => `${slide.heading} ${slide.description}`).join(" ");

describe("Help & Guides tutorial library", () => {
  it("gives owners every family and owner-management guide with the specified slide counts", () => {
    const guides = helpGuidesFor("owner");
    expect(guides.map(guide => guide.id)).toEqual([
      "getting-started", "today-home", "calendar", "calendar-connections", "recurring-activities", "family-sharing", "schedule-builder", "caregiver-setup", "timesheets",
    ]);
    expect(guides.map(guide => guide.slides.length)).toEqual([4, 5, 5, 5, 3, 4, 5, 5, 5]);
  });

  it("allows Editors to use scheduling guidance but keeps template management Owner-only", () => {
    const guides = helpGuidesFor("editor");
    expect(guides.some(guide => guide.id === "schedule-builder")).toBe(true);
    expect(guides.some(guide => guide.id === "caregiver-setup" || guide.id === "timesheets")).toBe(false);
    expect(text("editor")).toContain("Only Owners can save, update or delete templates");
  });

  it("gives family Viewers read-only guidance without scheduling or owner controls", () => {
    const guides = helpGuidesFor("viewer");
    expect(guides.map(guide => guide.id)).toEqual(["getting-started", "today-home", "calendar", "recurring-activities"]);
    expect(text("viewer")).toContain("read-only");
    expect(text("viewer")).not.toContain("Use Add Event to assign");
  });

  it("uses the three-slide mobile Schedule Builder guide with the existing copy action", () => {
    const guide = helpGuidesFor("editor", { device: "mobile" }).find(item => item.id === "schedule-builder");
    expect(guide?.slides).toHaveLength(3);
    expect(guide?.slides[2]?.action).toBe("copy-website");
    expect(guide?.slides[2]?.description).toContain("www.ourfamilycalendar.com");
  });

  it("separates connected, independent and combined caregiver Timesheet workflows", () => {
    expect(helpGuidesFor("connected").find(guide => guide.id === "timesheets")?.slides).toHaveLength(5);
    expect(helpGuidesFor("independent").find(guide => guide.id === "timesheets")?.slides).toHaveLength(5);
    expect(helpGuidesFor("both").map(guide => guide.id)).toContain("independent-timesheets");
    expect(text("connected")).toContain("Submit for family review");
    expect(text("independent")).toContain("email action or PDF-sharing options");
  });

  it("describes portrait views and the landscape five-day timeline on mobile", () => {
    const mobile = text("owner", "mobile");
    expect(mobile).toContain("Month, 3-Day or Day");
    expect(mobile).toContain("five-day timeline");
    expect(text("owner")).toContain("does not create a caregiver shift");
    expect(text("viewer")).not.toContain("Babysitter Needed");
  });

  it("gives independent caregivers a five-slide private childcare calendar guide", () => {
    const guide = helpGuidesFor("independent").find(item => item.id === "calendar");
    expect(guide?.slides).toHaveLength(5);
    const calendarText = (guide?.slides ?? []).map(slide => `${slide.heading} ${slide.description}`).join(" ");
    expect(calendarText).toContain("Add shift");
    expect(calendarText).toContain("All Families");
    expect(calendarText).toContain("Delete shift");
    expect(calendarText).toContain("Scheduled shift hours populate the family's timesheet");
    expect(calendarText).not.toContain("Add Event");
    expect(calendarText).not.toContain("categor");
    expect(calendarText).not.toContain("Google");
    expect(calendarText).not.toContain("family-member");
  });

  it("leaves screenshot slots unconfigured rather than displaying placeholders", () => {
    for (const audience of ["owner", "editor", "viewer", "connected", "independent", "both"] as const) {
      expect(helpGuidesFor(audience).every(guide => guide.slides.every(slide => slide.screenshot === undefined))).toBe(true);
    }
  });
});
