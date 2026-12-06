import { describe, expect, it } from "vitest";
import { bulkCandidates, previewBulkChange, protectedTimesheetEntry, type BulkOperation } from "@/lib/schedule-bulk";
import { type ExistingShift, type ScheduleDraft } from "@/lib/schedule-builder";
import { createDraftHistory, recordDraftChange, undoDraftChange, redoDraftChange } from "@/lib/schedule-draft-history";
import { planPublish } from "@/lib/schedule-publish";

let sequence = 0;
const id = () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`;
const original = (): ExistingShift => { const eventId = id(); return { eventId, key: `${eventId}-2027-02-02T09:00:00.000Z`, date: "2027-02-02", endDate: "2027-02-02", startAt: "2027-02-02T09:00:00.000Z", start: "09:00", end: "17:00", title: "Babysitter", assignment: { kind: "none" }, allDay: false, recurring: true, splitFromEventId: null, splitFromDate: null }; };
const run = (operation: BulkOperation, draft: ScheduleDraft = { shifts: [] }, existing = [original()], protectedKeys: string[] = []) => {
  const candidates = bulkCandidates(draft, existing);
  return { existing, result: previewBulkChange(draft, "2027-02", candidates, candidates.map(c => c.key), operation, existing, "2027-02-01", id, {}, protectedKeys) };
};

describe("private bulk schedule operations", () => {
  it("replaces caregiver without changing dates or hours and retains original recurrence identity", () => {
    const { result, existing } = run({ kind: "assign", assignment: { kind: "other", name: "Alex" } });
    expect(result.ready).toBe(true);
    expect(result.draft.shifts[0]).toMatchObject({ date: "2027-02-02", start: "09:00", end: "17:00", assignment: { kind: "other", name: "Alex" }, existing: { eventId: existing[0]?.eventId, occurrenceKey: existing[0]?.key } });
    expect(planPublish(result.draft, existing).ops[0]?.kind).toBe("update");
    expect(existing[0]?.assignment).toEqual({ kind: "none" });
  });
  it("changes start and end together without moving the date", () => {
    const { result } = run({ kind: "times", start: "10:00", end: "15:00" });
    expect(result.draft.shifts[0]).toMatchObject({ date: "2027-02-02", start: "10:00", end: "15:00" });
  });
  it("publishes a title-only rename as a reviewed update, never a duplicate", () => {
    const { result, existing } = run({ kind: "rename", title: "After school" });
    expect(result.draft.shifts[0]?.title).toBe("After school");
    expect(planPublish(result.draft, existing).ops.map(op => op.kind)).toEqual(["update"]);
  });
  it("stages published removals and restores the entire operation in one undo/redo action", () => {
    const a = original(); const b = { ...original(), date: "2027-02-03", endDate: "2027-02-03", startAt: "2027-02-03T09:00:00.000Z" };
    const draft: ScheduleDraft = { shifts: [], coverage: { ignored: ["gap"], noCare: [] } };
    const { result } = run({ kind: "remove" }, draft, [a, b]);
    expect(result.draft.removals).toHaveLength(2);
    expect(planPublish(result.draft, [a, b]).ops.map(op => op.kind)).toEqual(["exclude", "exclude"]);
    const history = recordDraftChange(createDraftHistory("family:2027-02", draft), result.draft);
    expect(history.past).toHaveLength(1);
    expect(undoDraftChange(history).present).toEqual(draft);
    expect(redoDraftChange(undoDraftChange(history)).present).toEqual(result.draft);
  });
  it("blocks duplicates and overlaps rather than dropping selected shifts", () => {
    const a = original(); const b = { ...original(), start: "18:00", end: "20:00" };
    const { result } = run({ kind: "times", start: "10:00", end: "15:00" }, { shifts: [] }, [a, b]);
    expect(result.changes).toHaveLength(2);
    expect(result.ready).toBe(false);
    expect(result.blockers.length).toBeGreaterThan(0);
  });
  it("blocks a selected shift with protected timesheet history", () => {
    const a = original();
    const { result } = run({ kind: "remove" }, { shifts: [] }, [a], [`${a.eventId}:${a.date}`]);
    expect(result.ready).toBe(false);
    expect(result.draft).toEqual({ shifts: [] });
  });
  const entry = { actual_time_confirmed: false, paid_hours: null, paid_note: null, owner_edited_at: null, note: null, timesheets: { status: "draft" } };
  it("protects confirmed actual hours", () => expect(protectedTimesheetEntry({ ...entry, actual_time_confirmed: true })).toBe(true));
  it("protects payment hours including an explicitly saved zero", () => expect(protectedTimesheetEntry({ ...entry, paid_hours: 0 })).toBe(true));
  it("protects payment annotations", () => expect(protectedTimesheetEntry({ ...entry, paid_note: "Paid cash" })).toBe(true));
  it.each(["submitted", "approved", "closed", "paid"])("protects %s timesheets", status => expect(protectedTimesheetEntry({ ...entry, timesheets: { status } })).toBe(true));
  it("allows unconfirmed draft scheduled hours", () => expect(protectedTimesheetEntry(entry)).toBe(false));
});