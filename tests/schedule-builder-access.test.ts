import { describe, expect, it } from "vitest";
import { canBuildSchedule } from "@/lib/schedule-builder";
import { requireScheduleOwnerRole } from "@/lib/schedule-bulk";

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

describe("saved template and bulk authorization", () => {
  it("allows only a verified Owner regardless of operation label", () => {
    expect(() => requireScheduleOwnerRole("owner")).not.toThrow();
    for (const role of ["editor", "viewer", null, undefined]) {
      expect(() => requireScheduleOwnerRole(role)).toThrow("Only a household Owner");
    }
  });
  it("retains Editor access to ordinary scheduling and template application", () => {
    expect(canBuildSchedule("editor")).toBe(true);
    expect(() => requireScheduleOwnerRole("editor")).toThrow();
  });
});
