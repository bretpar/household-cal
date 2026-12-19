import { getVerifiedMembership } from "@/lib/auth-guard";
import type { PaidDraft } from "@/components/TimesheetPaidFields";
import type { LeaveDraft } from "@/components/TimesheetLeaveFields";

/**
 * In-memory, session-only memory of the caregiver Timesheet's selected pay
 * period and unsaved editor drafts, so a round-trip to Calendar restores them.
 * Keyed by verified user+household; never persisted or saved to the server;
 * cleared on sign-out.
 */
export type TimesheetDraft = { date: string; start: string; end: string; note: string; paid?: PaidDraft; leave?: LeaveDraft };

type ScopeState = { period?: string; drafts: Map<string, TimesheetDraft> };
const scopes = new Map<string, ScopeState>();

function scope(selectedScope?: string): ScopeState | null {
  const m = getVerifiedMembership();
  if (!m) return null;
  if (selectedScope && !selectedScope.startsWith(`${m.userId}:`)) return null;
  const k = selectedScope ?? `${m.userId}:${m.family_id}`;
  let s = scopes.get(k);
  if (!s) scopes.set(k, (s = { drafts: new Map() }));
  return s;
}

export const draftKey = (timesheetId: string, entryId: string | null | undefined) =>
  `${timesheetId}:${entryId ?? "new"}`;

export function readTimesheetPeriod(selectedScope?: string): string | undefined {
  return scope(selectedScope)?.period;
}
export function writeTimesheetPeriod(periodStart: string, selectedScope?: string): void {
  const s = scope(selectedScope);
  if (s) s.period = periodStart;
}
export function readTimesheetDraft(key: string, selectedScope?: string): TimesheetDraft | undefined {
  return scope(selectedScope)?.drafts.get(key);
}
export function writeTimesheetDraft(key: string, draft: TimesheetDraft, selectedScope?: string): void {
  scope(selectedScope)?.drafts.set(key, draft);
}
export function clearTimesheetDraft(key: string, selectedScope?: string): void {
  scope(selectedScope)?.drafts.delete(key);
}
export function clearTimesheetSessions(scope?: { userId: string; familyId: string }): void {
  if (!scope) {
    scopes.clear();
    return;
  }
  const prefix = `${scope.userId}:${scope.familyId}`;
  for (const key of scopes.keys()) {
    if (key === prefix || key.startsWith(`${prefix}:`)) scopes.delete(key);
  }
}
