import { describe, expect, it } from "vitest";
import { helpGuidesFor, type HelpGuideId } from "@/lib/help-guides";
import { helpScreenshots, resolveHelpScreenshot, resolveHelpSupplementals } from "@/lib/help-screenshots";
import { helpScreenshotAssets } from "@/lib/help-screenshot-assets";
import mapping from "@/lib/help-screenshot-mapping.json";

describe("supplied Help screenshot assignments", () => {
  it("keeps 118 unique originals, 189 static assignments and 30 conditional slots", () => {
    expect(Object.keys(helpScreenshotAssets)).toHaveLength(118);
    expect(new Set(Object.values(helpScreenshotAssets).map(shot => shot.src)).size).toBe(118);
    expect(Object.keys(helpScreenshots)).toHaveLength(189);
    expect(Object.keys(mapping)).toHaveLength(219);
  });

  it("gates Owner Timesheets screenshots on explicitly enabled Timesheets", () => {
    for (const device of ["mobile", "desktop"] as const) {
      for (const [guide, slide] of [["getting-started", 3], ...[1, 2, 3, 4, 5].map(slide => ["timesheets", slide])] as [HelpGuideId, number][]) {
        expect(resolveHelpScreenshot(guide, slide, device, "owner", { timesheets: true })).toBeDefined();
        expect(resolveHelpScreenshot(guide, slide, device, "owner", { timesheets: false })).toBeUndefined();
        expect(resolveHelpScreenshot(guide, slide, device, "owner")).toBeUndefined();
      }
    }
  });

  it("uses connected Log Hours or Quick Look according to the same Timesheets option as the text", () => {
    for (const device of ["mobile", "desktop"] as const) {
      const log = resolveHelpScreenshot("today-home", 4, device, "connected", { timesheets: true });
      const quick = resolveHelpScreenshot("today-home", 4, device, "connected", { timesheets: false });
      expect(log?.src).toBe(helpScreenshotAssets[`assets/today-home-4-${device}.connected.webp`]?.src);
      expect(quick?.src).toBe(helpScreenshotAssets[`assets/today-home-4-${device}.connected-quick-look.webp`]?.src);
      expect(quick?.src).not.toBe(log?.src);
      expect(helpGuidesFor("connected", { device, timesheets: false }).find(guide => guide.id === "today-home")?.slides[3]?.screenshot).toEqual(quick);
      expect(resolveHelpScreenshot("timesheets", 2, device, "connected", { timesheets: false })).toBeUndefined();
    }
  });

  it("never illustrates connected edit access with a read-only notice", () => {
    for (const device of ["mobile", "desktop"] as const) {
      for (const [guide, slide] of [["calendar", 4], ["today-home", 5]] as const) {
        expect(resolveHelpScreenshot(guide, slide, device, "connected", { calendarEditable: false })).toBeDefined();
        expect(resolveHelpScreenshot(guide, slide, device, "connected", { calendarEditable: true })).toBeUndefined();
      }
      expect(resolveHelpScreenshot("calendar", 3, device, "connected", { calendarEditable: true })).toBeUndefined();
    }
  });

  it("keeps missing roles, external workflows and supplemental examples separate", () => {
    expect(resolveHelpScreenshot("calendar", 1, "desktop", "viewer")).toBeUndefined();
    expect(resolveHelpScreenshot("calendar", 1, "mobile", "viewer")).toBeDefined();
    expect(resolveHelpScreenshot("calendar", 1, "mobile", "both")).toBeUndefined();
    expect(resolveHelpScreenshot("family-sharing", 2, "mobile", "owner")).toBeUndefined();
    expect(resolveHelpScreenshot("calendar-connections", 5, "mobile", "owner")).toBeUndefined();
    expect(resolveHelpSupplementals("calendar", 1, "mobile", "owner")).toHaveLength(3);
    expect(resolveHelpSupplementals("calendar", 1, "mobile", "viewer")).toHaveLength(0);
    expect(resolveHelpScreenshot("calendar-connections", 1, "mobile", "owner")?.src).toBe(helpScreenshotAssets["assets/calendar-connections-4-mobile.owner.webp"]?.src);
  });
});
