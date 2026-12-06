import { describe, expect, it } from "vitest";
import { buildTemplate, monthlyTemplateFromDraft, previewTemplate, resolveTemplatePreview, templateAssignments, templateSchema, type ProposedShift } from "@/lib/schedule-builder";

let counter = 0;
const id = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;

describe("reusable schedule templates", () => {
  it("keeps legacy weekly templates compatible", () => {
    const legacy = { assignment: { kind: "none" as const }, weekdays: [{ day: 1, start: "09:00", end: "17:00" }] };
    expect(templateSchema.parse(legacy)).toEqual(legacy);
    expect(buildTemplate("2027-02", legacy, id).map(s => s.date)).toEqual(["2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22"]);
  });
  it("uses independent weekday hours and optional assignment overrides", () => {
    const defaultAssignment = { kind: "caregiver" as const, family_member_id: id() };
    const t = { assignment: defaultAssignment, weekdays: [
      { day: 1, start: "09:00", end: "17:00" },
      { day: 2, start: "10:00", end: "14:00", assignment: { kind: "other" as const, name: "Alex" } },
      { day: 3, start: "08:00", end: "12:00", assignment: { kind: "none" as const } },
    ] };
    const shifts = buildTemplate("2027-02", t, id);
    expect(shifts.find(s => s.date === "2027-02-01")).toMatchObject({ start: "09:00", end: "17:00", assignment: defaultAssignment });
    expect(shifts.find(s => s.date === "2027-02-02")).toMatchObject({ start: "10:00", end: "14:00", assignment: { kind: "other", name: "Alex" } });
    expect(shifts.find(s => s.date === "2027-02-03")).toMatchObject({ start: "08:00", end: "12:00", assignment: { kind: "none" } });
    expect(templateAssignments(t)).toEqual([defaultAssignment, { kind: "other", name: "Alex" }, { kind: "none" }]);
  });
  it("maps monthly draft shifts by weekday and ordinal, preserving hours, titles and caregivers without event references", () => {
    const assignment = { kind: "caregiver" as const, family_member_id: id() };
    const shift: ProposedShift = { id: id(), date: "2027-03-08", start: "10:15", end: "16:45", title: "School pickup", assignment,
      existing: { eventId: id(), occurrenceKey: "original", startAt: "2027-03-08T10:15:00Z", splitFromEventId: null, splitFromDate: null } };
    const t = monthlyTemplateFromDraft("2027-03", { shifts: [shift], removals: [] });
    const mapped = buildTemplate("2027-04", t, id);
    expect(mapped).toHaveLength(1);
    expect(mapped[0]).toMatchObject({ date: "2027-04-12", start: "10:15", end: "16:45", title: "School pickup", assignment });
    expect(mapped[0]?.existing).toBeUndefined();
    expect(mapped[0]?.confirmation).toBeUndefined();
    expect(shift.date).toBe("2027-03-08");
  });
  it("flags an absent fifth weekday rather than moving or silently dropping it", () => {
    const t = monthlyTemplateFromDraft("2027-03", { shifts: [{ id: id(), date: "2027-03-29", start: "09:00", end: "17:00", title: "Fifth Monday", assignment: { kind: "none" } }] });
    const preview = previewTemplate("2027-04", t, id);
    expect(preview.shifts).toEqual([]);
    expect(preview.unmapped).toEqual([{ index: 0, day: 1, occurrence: 5, title: "Fifth Monday" }]);
    expect(() => buildTemplate("2027-04", t, id)).toThrow("cannot map");
  });
  it("keeps missing slots unresolved until a date or explicit omission is chosen", () => {
    const t = monthlyTemplateFromDraft("2027-03", { shifts: [{ id: id(), date: "2027-03-29", start: "10:15", end: "16:45", title: "Fifth Monday", assignment: { kind: "other", name: "Alex" } }] });
    const preview = previewTemplate("2027-04", t, id);
    expect(resolveTemplatePreview("2027-04", t, preview, {}, id)).toEqual({ shifts: [], unresolved: [0], omitted: [] });
    expect(resolveTemplatePreview("2027-04", t, preview, { 0: null }, id)).toEqual({ shifts: [], unresolved: [], omitted: [0] });
  });
  it("preserves the shift and saved pattern when an explicit replacement date is chosen", () => {
    const t = monthlyTemplateFromDraft("2027-03", { shifts: [{ id: id(), date: "2027-03-29", start: "10:15", end: "16:45", title: "Fifth Monday", assignment: { kind: "other", name: "Alex" } }] });
    const before = structuredClone(t);
    const preview = previewTemplate("2027-04", t, id);
    const result = resolveTemplatePreview("2027-04", t, preview, { 0: "2027-04-30" }, id);
    expect(result.unresolved).toEqual([]);
    expect(result.shifts).toHaveLength(1);
    expect(result.shifts[0]).toMatchObject({ date: "2027-04-30", start: "10:15", end: "16:45", title: "Fifth Monday", assignment: { kind: "other", name: "Alex" } });
    expect(t).toEqual(before);
  });
  it("rejects invalid, out-of-month and past replacement dates", () => {
    const t = monthlyTemplateFromDraft("2027-03", { shifts: [{ id: id(), date: "2027-03-29", start: "09:00", end: "17:00", title: "Fifth Monday", assignment: { kind: "none" } }] });
    const preview = previewTemplate("2027-04", t, id);
    for (const date of ["2027-04-31", "2027-05-03", "2027-04-01"]) {
      expect(resolveTemplatePreview("2027-04", t, preview, { 0: date }, id, "2027-04-15")).toEqual({ shifts: [], unresolved: [0], omitted: [] });
    }
  });
});