import { describe, expect, it } from "vitest";
import { canBuildSchedule } from "@/lib/schedule-builder";
import { requireScheduleDraftRole, requireScheduleOwnerRole } from "@/lib/schedule-bulk";

/**
 * The Babysitter Schedule workspace is open to household Owners and Editors
 * (Activities shows the card to anyone with canEdit; the server functions and
 * the database policies accept both roles). Viewers and caregivers stay out.
 */
describe("canBuildSchedule", () => {
  it("allows owners and editors", () => {
    expect(canBuildSchedule("owner")).toBe(true);
    expect(canBuildSchedule("editor")).toBe(true);
  });

  it("rejects viewers, caregivers and unknown roles", () => {
    expect(canBuildSchedule("viewer")).toBe(false);
    expect(canBuildSchedule(null)).toBe(false);
    expect(canBuildSchedule(undefined)).toBe(false);
    expect(canBuildSchedule("caregiver" as never)).toBe(false);
  });
});

describe("schedule draft and saved template authorization", () => {
  it("allows Owners and Editors to make individual and bulk draft changes", () => {
    expect(() => requireScheduleDraftRole("owner")).not.toThrow();
    expect(() => requireScheduleDraftRole("editor")).not.toThrow();
  });
  it("rejects Viewers, caregivers and unknown roles from household drafts", () => {
    for (const role of ["viewer", null, undefined] as const) {
      expect(() => requireScheduleDraftRole(role)).toThrow("Only a household Owner or Editor");
    }
    expect(() => requireScheduleDraftRole("caregiver" as never)).toThrow("Only a household Owner or Editor");
  });
  it("keeps saved template management Owner-only", () => {
    expect(() => requireScheduleOwnerRole("owner")).not.toThrow();
    for (const role of ["editor", "viewer", null, undefined]) {
      expect(() => requireScheduleOwnerRole(role)).toThrow("Only a household Owner");
    }
  });
});
