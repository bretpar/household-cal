import type { AgreementCommand, OwnerReview, ReviewSlot } from "./schedule-agreement";
import { deleteDraftShift, draftSchema, type ProposedShift } from "./schedule-builder";
import { scheduleRows, type Exceptions } from "./schedule-review-mobile";

export type OwnerResponse = Extract<AgreementCommand, { action: "accept" | "revise" }>;
export function outstanding(view: OwnerReview) {
  return view.required.filter((id) => !view.accepted.includes(id));
}
export function recipient(v: OwnerReview, draft: Exceptions, date: string) {
  const id = draft.recipients?.[date] ?? v.counter?.memberId ?? v.required[0];
  if (!id || !v.required.includes(id)) throw Error("Select a caregiver.");
  return id;
}
export function shiftMember(v: OwnerReview, id: string) {
  const a =
    v.draft.shifts.find((s) => s.id === id)?.assignment ??
    v.ops.find((o) => o.shiftId === id)?.original?.assignment;
  return a?.kind === "caregiver" ? a.family_member_id : v.counter?.memberId;
}
export function ownerRows(v: OwnerReview, draft: Exceptions) {
  const ids = new Set([
    ...v.ops.map((o) => o.shiftId),
    ...(v.counter?.changes ?? []).map((c) => c.id),
  ]);
  const changes = [...ids].map((id) => {
    const op = v.ops.find((o) => o.shiftId === id);
    const delta = v.counter?.changes.find((c) => c.id === id);
    const after = v.draft.shifts.find((s) => s.id === id) ?? null;
    return {
      id,
      before: op?.original ?? null,
      after,
      editable: true,
      withdrawn: !op && !after ? delta?.before : null,
    };
  });
  const rows = scheduleRows(
    { status: v.status === "published" ? "published" : "awaiting_caregivers", changes },
    draft,
  );
  for (const c of changes) {
    if (c.withdrawn)
      rows.push({
        id: c.id,
        kind: "proposed",
        slot: c.withdrawn,
        editable: !draft.edits[c.id],
        removed: true,
      });
    const edit = draft.edits[c.id];
    if (c.withdrawn && edit?.kind === "change")
      rows.push({ id: c.id, kind: "requested", slot: edit, editable: true });
  }
  return rows.map((r) => {
    const id = r.id.replace(/^before-/, "");
    const original = v.ops.find((o) => o.shiftId === id)?.original?.assignment;
    const member =
      r.kind === "confirmed" && original?.kind === "caregiver"
        ? original.family_member_id
        : draft.edits[id]?.kind === "add"
          ? recipient(v, draft, r.slot.date)
          : shiftMember(v, id);
    return { ...r, caption: member ? (v.names?.[member] ?? "Caregiver") : "Caregiver" };
  });
}
function fields({ date, start, end, title }: ReviewSlot) {
  return { date, start, end, title };
}
export function ownerResponse(v: OwnerReview, draft: Exceptions, requestId: string): OwnerResponse {
  if (v.status !== "awaiting_owner") throw Error("Reload the current version.");
  const { familyId, month, agreementId, version } = v;
  const scope = { familyId, month, agreementId, version, requestId };
  const comments = Object.entries(draft.comments)
    .filter(([, text]) => text.trim())
    .map(([date, text]) => ({ date, text: text.trim(), memberId: recipient(v, draft, date) }));
  if (!comments.length && !Object.keys(draft.edits).length) return { ...scope, action: "accept" };
  let next = v.draft;
  for (const [id, edit] of Object.entries(draft.edits)) {
    const existing = [...next.shifts, ...(next.removals ?? [])].find((s) => s.id === id);
    const op = v.ops.find((o) => o.shiftId === id);
    if (edit.kind === "remove") {
      if (
        !existing ||
        !next.shifts.includes(existing) ||
        (!op && !v.counter?.changes.some((c) => c.id === id))
      )
        throw Error("Refresh this shift.");
      next = deleteDraftShift(next, existing, !!op?.original || !!existing.existing);
      continue;
    }
    if (edit.kind === "add" && existing) throw Error("Duplicate shift.");
    if (edit.kind === "change" && !op && !v.counter?.changes.some((c) => c.id === id))
      throw Error("Refresh this shift.");
    const memberId = edit.kind === "add" ? recipient(v, draft, edit.date) : shiftMember(v, id);
    if (!memberId || !v.required.includes(memberId)) throw Error("Check the assignment.");
    const shift: ProposedShift = {
      id,
      ...fields(edit),
      assignment: { kind: "caregiver", family_member_id: memberId },
      ...(existing?.existing ? { existing: existing.existing } : {}),
    };
    next = {
      ...next,
      shifts: [...next.shifts.filter((s) => s.id !== id), shift],
      removals: (next.removals ?? []).filter((s) => s.id !== id),
    };
  }
  return { ...scope, action: "revise", draft: draftSchema.parse(next), comments };
}
