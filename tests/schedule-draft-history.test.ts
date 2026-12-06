import { describe, expect, it } from "vitest";
import { appendProposals, buildTemplate, deleteDraftShift, type ProposedShift, type ScheduleDraft } from "@/lib/schedule-builder";
import { createDraftHistory, recordDraftChange, replaceDraftHistory, undoDraftChange, redoDraftChange } from "@/lib/schedule-draft-history";

let counter = 0;
const id = () => `00000000-0000-4000-8000-${String(++counter).padStart(12, "0")}`;
const scope = "household-a:2027-02";
const shift = (): ProposedShift => ({ id: id(), date: "2027-02-01", start: "09:00", end: "17:00", title: "Babysitter", assignment: { kind: "none" } });

describe("private schedule draft history", () => {
  it("keeps exactly the last 30 meaningful actions", () => {
    let history = createDraftHistory(scope, { shifts: [shift()] });
    for (let action = 1; action <= 35; action++) history = recordDraftChange(history, { shifts: history.present.shifts.map(s => ({ ...s, title: `Change ${action}` })) });
    expect(history.past).toHaveLength(30);
    for (let action = 0; action < 30; action++) history = undoDraftChange(history);
    expect(history.present.shifts[0]?.title).toBe("Change 5");
    expect(undoDraftChange(history)).toBe(history);
    expect(history.future).toHaveLength(30);
  });
  it("records an entire template application as one action and restores it with redo", () => {
    const original: ScheduleDraft = { shifts: [shift()] };
    const proposals = buildTemplate("2027-02", { assignment: { kind: "other", name: "Alex" }, weekdays: [{ day: 2, start: "10:00", end: "14:00" }] }, id);
    const applied = appendProposals(original, proposals);
    const history = recordDraftChange(createDraftHistory(scope, original), applied);
    expect(history.past).toHaveLength(1);
    const undone = undoDraftChange(history);
    expect(undone.present).toEqual(original);
    expect(redoDraftChange(undone).present).toEqual(applied);
    expect(original.shifts).toHaveLength(1);
  });
  it("restores complete staged edits and deletions through Clear Draft", () => {
    const edited = { ...shift(), title: "Modified published shift", assignment: { kind: "other" as const, name: "Alex" },
      existing: { eventId: id(), occurrenceKey: "published-occurrence", startAt: "2027-02-01T09:00:00Z", splitFromEventId: null, splitFromDate: null } };
    const original: ScheduleDraft = { shifts: [edited], coverage: { ignored: ["gap-1"], noCare: ["2027-02-02"] } };
    const removed = deleteDraftShift(original, edited, true);
    let history = recordDraftChange(createDraftHistory(scope, original), removed);
    history = recordDraftChange(history, { shifts: [] });
    expect(undoDraftChange(history).present).toEqual(removed);
    expect(undoDraftChange(undoDraftChange(history)).present).toEqual(original);
    expect(redoDraftChange(undoDraftChange(history)).present).toEqual({ shifts: [] });
  });
  it("clears redo on a new change but not on equivalent draft content", () => {
    const original = { shifts: [shift()] };
    const changed = { shifts: original.shifts.map(s => ({ ...s, title: "Edited" })) };
    const undone = undoDraftChange(recordDraftChange(createDraftHistory(scope, original), changed));
    expect(recordDraftChange(undone, structuredClone(original))).toBe(undone);
    const newChange = recordDraftChange(undone, { shifts: original.shifts.map(s => ({ ...s, assignment: { kind: "other", name: "Sam" } })) });
    expect(newChange.future).toEqual([]);
    expect(redoDraftChange(newChange)).toBe(newChange);
  });
  it("preserves session history for the same saved unpublished draft", () => {
    const history = recordDraftChange(createDraftHistory(scope, { shifts: [] }), { shifts: [shift()] });
    expect(replaceDraftHistory(history, scope, structuredClone(history.present))).toBe(history);
    expect(undoDraftChange(history).present).toEqual({ shifts: [] });
  });
  it("resets history for a different household, month, replacement, or publication", () => {
    const history = recordDraftChange(createDraftHistory(scope, { shifts: [] }), { shifts: [shift()] });
    for (const nextScope of ["household-b:2027-02", "household-a:2027-03"]) {
      const switched = replaceDraftHistory(history, nextScope, history.present);
      expect(switched.scope).toBe(nextScope);
      expect(switched.past).toEqual([]);
      expect(switched.future).toEqual([]);
    }
    expect(replaceDraftHistory(history, scope, { shifts: [] }).past).toEqual([]);
    expect(replaceDraftHistory(history, scope, history.present, true).past).toEqual([]);
  });
  it("isolates history snapshots from later mutations", () => {
    const original = { shifts: [shift()] };
    const history = createDraftHistory(scope, original);
    const first = original.shifts[0];
    if (!first) throw new Error("Expected a shift");
    first.title = "Mutated outside history";
    expect(history.present.shifts[0]?.title).toBe("Babysitter");
  });
});