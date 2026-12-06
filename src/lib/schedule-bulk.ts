import { z } from "zod";
import { assignmentSchema, canBuildSchedule, deleteDraftShift, draftSchema, existingToProposal, proposalConflictReason, proposalOrphaned, sameIdentity, sameSlot, shiftSchema, type Assignment, type ExistingShift, type ProposedShift, type ScheduleDraft } from "@/lib/schedule-builder";

export const bulkOperationSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("assign"), assignment: assignmentSchema }),
  z.object({ kind: z.literal("times"), start: z.string(), end: z.string() }),
  z.object({ kind: z.literal("rename"), title: z.string().trim().min(1).max(200) }),
  z.object({ kind: z.literal("remove") }),
]);

export function requireScheduleDraftRole(role: Parameters<typeof canBuildSchedule>[0]) {
  if (!canBuildSchedule(role)) throw new Error("Only a household Owner or Editor can use schedule drafts.");
}

export function requireScheduleOwnerRole(role: string | null | undefined) {
  if (role !== "owner") throw new Error("Only a household Owner can manage saved templates.");
}

export type BulkOperation =
  | { kind: "assign"; assignment: Assignment }
  | { kind: "times"; start: string; end: string }
  | { kind: "rename"; title: string }
  | { kind: "remove" };
export interface BulkCandidate { key: string; shift: ProposedShift | ExistingShift }
export interface BulkChange { key: string; before: ProposedShift; after: ProposedShift | null; issue: string | null }
export function protectedTimesheetEntry(row: { actual_time_confirmed: boolean; paid_hours: number | null; paid_note: string | null; owner_edited_at: string | null; note: string | null; timesheets: { status: string } }): boolean {
  return row.actual_time_confirmed || row.paid_hours !== null || row.paid_note !== null || row.owner_edited_at !== null
    || row.note !== null || !["draft", "needs_correction"].includes(row.timesheets.status);
}

/** Effective cards only; published identities and individual occurrence references stay intact. */
export function bulkCandidates(draft: ScheduleDraft, existing: ExistingShift[], mapped: Record<string, string> = {}): BulkCandidate[] {
  const represents = (p: ProposedShift, e: ExistingShift) => sameIdentity(p, e) || mapped[p.id] === e.eventId;
  return [
    ...draft.shifts.map(shift => ({ key: shift.id, shift })),
    ...existing.filter(e => ![...draft.shifts, ...(draft.removals ?? [])].some(p => represents(p, e))).map(shift => ({ key: shift.key, shift })),
  ].sort((a, b) => a.shift.date.localeCompare(b.shift.date) || a.shift.start.localeCompare(b.shift.start) || a.key.localeCompare(b.key));
}
export function bulkCaregiverKey(a: Assignment): string { return a.kind === "caregiver" ? a.family_member_id : a.kind; }

/** One immutable draft result, never live mutations; unsafe selections block the whole application. */
export function previewBulkChange(draft: ScheduleDraft, month: string, candidates: BulkCandidate[], selected: readonly string[],
  operation: BulkOperation, existing: ExistingShift[], today: string, makeId: (key: string) => string, mapped: Record<string, string> = {}, protectedOccurrences: readonly string[] = []) {
  const keys = new Set(selected);
  const changes: BulkChange[] = [];
  let next = draftSchema.parse(draft);
  const blockers: string[] = [];
  for (const candidate of candidates.filter(c => keys.has(c.key))) {
    const source = candidate.shift;
    if (source.date < today || !source.date.startsWith(`${month}-`)) { blockers.push(`${source.date}: past or out-of-month shifts are read-only.`); continue; }
    if ("key" in source && (source.allDay || source.date !== source.endDate || source.start >= source.end)) {
      blockers.push(`${source.date}: all-day or overnight shifts need individual review.`); continue;
    }
    const before = "key" in source ? existingToProposal(source, makeId(candidate.key)) : source;
    const original = existing.find(e => sameIdentity(before, e) || mapped[before.id] === e.eventId);
    if (before.existing && (original && original.date < today || proposalOrphaned(before, existing, mapped))) {
      blockers.push(`${source.date}: the original shift needs individual review.`); continue;
    }
    const ref = before.existing;
    if (original && [`${original.eventId}:${original.date}`, ...(ref?.splitFromEventId && ref.splitFromDate ? [`${ref.splitFromEventId}:${ref.splitFromDate}`] : [])].some(key => protectedOccurrences.includes(key))) {
      blockers.push(`${source.date}: confirmed hours, payment details or protected timesheet history need review in Timesheets.`); continue;
    }
    const { confirmation: _confirmation, ...base } = before;
    const after = operation.kind === "remove" ? null : shiftSchema.parse({ ...base,
      ...(operation.kind === "assign" ? { assignment: operation.assignment } : operation.kind === "times" ? { start: operation.start, end: operation.end } : { title: operation.title }),
    });
    if (after && sameSlot(before, after) && before.title === after.title) continue;
    changes.push({ key: candidate.key, before, after, issue: null });
    next = after ? draftSchema.parse({ ...next, shifts: [...next.shifts.filter(s => s.id !== before.id), after] })
      : deleteDraftShift(next, before, !!before.existing || !!mapped[before.id]);
  }
  if (keys.size !== candidates.filter(c => keys.has(c.key)).length) blockers.push("Some selected shifts are no longer available. Select them again.");
  const kept = existing.filter(e => !(next.removals ?? []).some(p => sameIdentity(p, e) || mapped[p.id] === e.eventId));
  for (const change of changes) {
    if (!change.after) continue;
    const proposal = next.shifts.find(s => s.id === change.after?.id);
    if (!proposal) { blockers.push("A selected shift could not be verified in the preview."); continue; }
    change.issue = proposalConflictReason(proposal, kept, next.shifts, mapped);
    if (change.issue) blockers.push(`${change.before.date}: ${change.issue}`);
  }
  return { draft: next, changes, blockers, ready: changes.length > 0 && blockers.length === 0 };
}