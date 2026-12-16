import { sameIdentity, type ExistingShift } from "@/lib/schedule-builder";
import type { CalendarSource, FamilyMember } from "@/lib/family-data";
import { computeCoverage, type CoverageInput, type CoverageResult, type CoverageSettings, type DayCoverage, type ParentWorkDay } from "@/lib/smart-coverage";

/** Resolve a work calendar's linked member, or its unique configured parent initial. */
export function resolveParentMember(label: string, sourceId: string | null | undefined, sources: CalendarSource[], members: FamilyMember[]): FamilyMember | undefined {
  const memberId = sources.find(s => s.id === sourceId)?.subscription_member_id;
  const linked = members.find(m => m.id === memberId);
  if (linked) return linked;
  const initial = label.trim().charAt(0).toUpperCase();
  const matches = members.filter(m => m.active && !m.removed_at && m.role === "parent" && m.initial.trim().toUpperCase() === initial);
  return matches.length === 1 ? matches[0] : undefined;
}

/** Adapt the displayed private schedule to the existing coverage engine. */
export function computeScheduleCoverage(input: CoverageInput, publishedEvents: Record<string, string> = {}, appliedRemovals: string[] = []): CoverageResult {
  const replaces = (shift: CoverageInput["draft"]["shifts"][number], existing: ExistingShift) =>
    sameIdentity(shift, existing) || publishedEvents[shift.id] === existing.eventId;
  const removals = (input.draft.removals ?? []).filter(s => !appliedRemovals.includes(s.id));
  const existing = input.existing.filter(e => !input.draft.shifts.some(s => replaces(s, e)) && !removals.some(s => replaces(s, e)));
  return computeCoverage({ ...input, existing });
}

/** Inline red warnings require complete work data for this particular day. */
export function confirmedCoverageGaps(result: CoverageResult, settings: CoverageSettings, _month?: string): Record<string, DayCoverage> {
  if (settings.parents.some(p => !p.sourceId || p.health !== "ok")) return {};
  return Object.fromEntries(result.days.filter(d => !d.ignoredAllDay && (d.status === "missing" || d.status === "partial") && d.uncovered.length > 0).map(d => [d.date, d]));
}

export type CoverageSummary = { kind: "unchecked" } | { kind: "gaps"; days: number } | { kind: "covered" };

/**
 * Toolbar coverage status from the same result and complete-data rule as the
 * month cells. Days needing review (all-day work) never count as covered.
 */
export function coverageSummary(result: CoverageResult, settings: CoverageSettings): CoverageSummary {
  if (!settings.parents.length || settings.parents.some(p => !p.sourceId || p.health !== "ok")) return { kind: "unchecked" };
  const days = Object.keys(confirmedCoverageGaps(result, settings)).length;
  if (days > 0) return { kind: "gaps", days };
  if (result.days.some(d => d.ignoredAllDay || d.status === "review")) return { kind: "unchecked" };
  return { kind: "covered" };
}

/** Inline green checks use the same complete-data rule as the red warnings. */
export function confirmedCoveredDays(result: CoverageResult, settings: CoverageSettings): Record<string, DayCoverage> {
  if (settings.parents.some(p => !p.sourceId || p.health !== "ok")) return {};
  return Object.fromEntries(result.days.filter(d => !d.ignoredAllDay && d.status === "covered").map(d => [d.date, d]));
}

/** Compact household-time label: 480 -> "8a", 450 -> "7:30a", 930 -> "3:30p". */
export const compactWorkTime = (minutes: number) => {
  const hour = Math.floor(minutes / 60) % 24, minute = minutes % 60;
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""}${hour < 12 ? "a" : "p"}`;
};

/**
 * Monthly-grid work-hours lines: only work hours the parent's calendar actually
 * shows. Missing, hidden or out-of-range work data renders nothing here — its
 * incomplete-data warnings stay inside Check Coverage.
 */
export function workHourLines(day: ParentWorkDay): string[] {
  const times = workHourTimes(day);
  return times ? [`${day.label} · ${times}`] : [];
}

/** Individual compact work-time ranges for stacked monthly-grid rows. */
export function workHourTimeRanges(day: ParentWorkDay): string[] {
  return day.intervals.map(([a, b]) => `${compactWorkTime(a)}–${compactWorkTime(b)}`);
}

/** The times part of a work-hours line, "" when the calendar shows no work. */
export function workHourTimes(day: ParentWorkDay): string {
  return workHourTimeRanges(day).join(", ");
}

/** "07:15" -> "7:15a", "17:00" -> "5p". */
export const compactClock = (time: string) => compactWorkTime(Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5)));