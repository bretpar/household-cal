import { draftSchema, reconcilePublishedDraft, type ScheduleDraft } from "@/lib/schedule-builder";

export const DRAFT_HISTORY_LIMIT = 30;
export interface ScheduleDraftHistory {
  scope: string;
  past: ScheduleDraft[];
  present: ScheduleDraft;
  future: ScheduleDraft[];
}

/** Compare meaningful draft content, not object identity or incidental list order. */
export function sameDraft(a: ScheduleDraft, b: ScheduleDraft): boolean {
  const signature = (draft: ScheduleDraft) => {
    const parsed = draftSchema.parse(draft);
    return JSON.stringify({
      shifts: [...parsed.shifts].sort((x, y) => x.id.localeCompare(y.id)),
      removals: [...(parsed.removals ?? [])].sort((x, y) => x.id.localeCompare(y.id)),
      coverage: { ignored: [...(parsed.coverage?.ignored ?? [])].sort(), noCare: [...(parsed.coverage?.noCare ?? [])].sort() },
    });
  };
  return signature(a) === signature(b);
}
const snapshot = (draft: ScheduleDraft): ScheduleDraft => structuredClone(draftSchema.parse(draft));
export function createDraftHistory(scope: string, draft: ScheduleDraft): ScheduleDraftHistory {
  return { scope, past: [], present: snapshot(draft), future: [] };
}
/** Only confirmed live changes invalidate draft history; failed publication is a no-op. */
export function reconcileDraftHistory(history: ScheduleDraftHistory, appliedShiftIds: readonly string[]): ScheduleDraftHistory {
  return appliedShiftIds.length === 0 ? history : createDraftHistory(history.scope, reconcilePublishedDraft(history.present, appliedShiftIds));
}
export function replaceDraftHistory(history: ScheduleDraftHistory, scope: string, draft: ScheduleDraft, reset = false): ScheduleDraftHistory {
  return !reset && scope === history.scope && sameDraft(history.present, draft) ? history : createDraftHistory(scope, draft);
}
/** A complete operation (including a template/bulk application) records one snapshot. */
export function recordDraftChange(history: ScheduleDraftHistory, next: ScheduleDraft): ScheduleDraftHistory {
  if (sameDraft(history.present, next)) return history;
  return { ...history, past: [...history.past, snapshot(history.present)].slice(-DRAFT_HISTORY_LIMIT), present: snapshot(next), future: [] };
}
export function undoDraftChange(history: ScheduleDraftHistory): ScheduleDraftHistory {
  const previous = history.past.at(-1);
  if (!previous) return history;
  return { ...history, past: history.past.slice(0, -1), present: snapshot(previous), future: [snapshot(history.present), ...history.future].slice(0, DRAFT_HISTORY_LIMIT) };
}
export function redoDraftChange(history: ScheduleDraftHistory): ScheduleDraftHistory {
  const next = history.future[0];
  if (!next) return history;
  return { ...history, past: [...history.past, snapshot(history.present)].slice(-DRAFT_HISTORY_LIMIT), present: snapshot(next), future: history.future.slice(1) };
}