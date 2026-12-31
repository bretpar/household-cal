/**
 * Pure review-state helpers for the Babysitter Schedule Builder's
 * Review & Publish flow. UI-free so the same rules can back a future
 * mobile review interface. Planning itself stays server-side; these
 * helpers only group the returned plan and decide review readiness.
 */
import type { PublishPlan, PublishPlanOp } from "@/lib/schedule-publish";
import type { ScheduleDraft } from "@/lib/schedule-builder";

export interface GroupedPlanOps {
  /** New shifts the draft would add. */
  creates: PublishPlanOp[];
  /** Proposed modifications to existing calendar occurrences. */
  updates: PublishPlanOp[];
  /** Proposals whose referenced occurrence is gone or whose published event vanished. */
  conflicts: PublishPlanOp[];
  /** Occurrence removals: unsupported by the builder; always block readiness. */
  excludes: PublishPlanOp[];
  /** Proposals identical to the existing occurrence. */
  unchanged: PublishPlanOp[];
}

export function groupPlanOps(plan: PublishPlan): GroupedPlanOps {
  const groups: GroupedPlanOps = { creates: [], updates: [], conflicts: [], excludes: [], unchanged: [] };
  for (const op of plan.ops) {
    if (op.kind === "create") groups.creates.push(op);
    else if (op.kind === "update") groups.updates.push(op);
    else if (op.kind === "conflict") groups.conflicts.push(op);
    else if (op.kind === "exclude") groups.excludes.push(op);
    else groups.unchanged.push(op);
  }
  return groups;
}

/** A transfer needs both caregivers. Unchanged shifts never add approvers. */
export function approvalMembers(plan: PublishPlan, draft: ScheduleDraft): string[] {
  const ids = new Set<string>();
  const shifts = new Map(draft.shifts.map(s => [s.id, s]));
  for (const op of plan.ops) {
    if (op.kind === "unchanged" || op.kind === "conflict") continue;
    if (op.kind !== "create") {
      const before = op.original?.assignment;
      if (before?.kind !== "caregiver") return [];
      ids.add(before.family_member_id);
    }
    if (op.kind !== "exclude") {
      const after = shifts.get(op.shiftId)?.assignment;
      if (after?.kind !== "caregiver") return [];
      ids.add(after.family_member_id);
    }
  }
  return [...ids];
}

/**
 * Effective planned hours for the month: publishable draft shifts (new,
 * changed, unchanged) plus preserved existing shifts. Conflicts and
 * unsupported removals are excluded because they cannot publish.
 */
export function plannedHours(plan: PublishPlan, draft: ScheduleDraft): number {
  const minutes = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const byId = new Map(draft.shifts.map((s) => [s.id, s]));
  let total = 0;
  for (const op of plan.ops) {
    if (op.kind !== "create" && op.kind !== "update" && op.kind !== "unchanged") continue;
    const s = byId.get(op.shiftId);
    if (s) total += minutes(s.end) - minutes(s.start);
  }
  for (const e of plan.preserved) {
    if (!e.allDay && e.date === e.endDate) total += Math.max(0, minutes(e.end) - minutes(e.start));
  }
  return total / 60;
}

export interface ReviewReadiness {
  /** Update ops the Owner has not explicitly confirmed yet. */
  unreviewed: PublishPlanOp[];
  /** New-shift ops still outside the "Confirm additions" group approval. */
  unconfirmedAdds: PublishPlanOp[];
  conflictCount: number;
  exclusionCount: number;
  stale: boolean;
  /** Human-readable reasons publishing is not ready, in display order. */
  blockers: string[];
  ready: boolean;
}

/** True when the server returned a consistent, version-bound original for an update. */
export function originalVerified(op: PublishPlanOp): boolean {
  const o = op.original;
  return !!o && !!o.eventVersion && o.eventId === op.eventId && o.occurrenceKey === op.occurrenceKey;
}

/**
 * Decides whether a reviewed preview is ready to publish. Ready requires a
 * fresh (non-stale) preview, zero unresolved conflicts, and explicit group
 * confirmation of every nonempty category: modifications ("Confirm all
 * changes"), additions ("Confirm additions") and removals ("Confirm removals").
 * Existing occurrences are preserved by default and never need confirmation.
 * Group approval only supplies per-operation confirmation ids — it can never
 * clear a conflict, a missing/unverified original, a stale preview or an
 * authorization failure.
 */
export function reviewReadiness(
  plan: PublishPlan,
  confirmed: ReadonlySet<string>,
  stale: boolean,
): ReviewReadiness {
  const { updates, creates, conflicts, excludes } = groupPlanOps(plan);
  const unreviewed = [...updates, ...excludes].filter((op) => !confirmed.has(op.shiftId));
  const unconfirmedChanges = updates.filter((op) => !confirmed.has(op.shiftId));
  const unconfirmedAdds = creates.filter((op) => !confirmed.has(op.shiftId));
  const unconfirmedRemovals = excludes.filter((op) => !confirmed.has(op.shiftId));
  const unverified = [...updates, ...excludes].filter((op) => !originalVerified(op));
  const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);
  const blockers: string[] = [];
  if (unverified.length > 0) {
    blockers.push("Original details for some changed shifts couldn't be verified. Refresh the preview.");
  }
  if (stale) blockers.push("The draft changed since this preview. Save the draft and refresh the preview.");
  if (conflicts.length > 0) {
    blockers.push(`${conflicts.length} ${plural(conflicts.length, "conflict needs", "conflicts need")} attention in the builder.`);
  }
  if (unconfirmedChanges.length > 0) {
    const n = unconfirmedChanges.length;
    blockers.push(`Confirm all changes — ${n} ${plural(n, "modification", "modifications")} to existing shifts ${plural(n, "needs", "need")} confirmation.`);
  }
  if (unconfirmedAdds.length > 0) {
    const n = unconfirmedAdds.length;
    blockers.push(`Confirm additions — ${n} new ${plural(n, "shift", "shifts")} ${plural(n, "needs", "need")} confirmation.`);
  }
  if (unconfirmedRemovals.length > 0) {
    const n = unconfirmedRemovals.length;
    blockers.push(`Confirm removals — ${n} ${plural(n, "removal", "removals")} ${plural(n, "needs", "need")} confirmation.`);
  }
  return {
    unreviewed,
    unconfirmedAdds,
    conflictCount: conflicts.length,
    exclusionCount: excludes.length,
    stale,
    blockers,
    ready: blockers.length === 0,
  };
}
