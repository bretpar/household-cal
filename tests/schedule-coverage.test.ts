import { describe, expect, it } from "vitest";
import { computeScheduleCoverage, confirmedCoverageGaps, coverageSummary, confirmedCoveredDays, compactClock, resolveParentMember, workHourTimeRanges, workHourTimes } from "@/lib/schedule-coverage";
import type { CoverageInput } from "@/lib/smart-coverage";
import type { CalendarEvent, CalendarSource, FamilyMember } from "@/lib/family-data";
import type { ExistingShift, ProposedShift } from "@/lib/schedule-builder";

const date = "2026-11-02";
const event = (id: string, sourceId: string, start: string, end: string, allDay = false) => ({ id, calendar_source_id: sourceId, title: "Work", start_at: `${date}T${start}:00Z`, end_at: `${date}T${end}:00Z`, all_day: allDay, recurrence_rule: null, excluded_dates: [], participants: [], member_ids: [] }) as unknown as CalendarEvent;
const existing: ExistingShift = { key: "original-occurrence", eventId: "original", date, endDate: date, title: "Babysitter", start: "10:00", end: "15:00", allDay: false, startAt: `${date}T10:00:00Z`, splitFromEventId: null, splitFromDate: null, assignment: { kind: "other", name: "Sitter" } };
const proposal: ProposedShift = { id: "proposal", date, start: "10:00", end: "12:00", title: "Babysitter", assignment: existing.assignment, existing: { eventId: existing.eventId, occurrenceKey: existing.key, startAt: existing.startAt } };
const input = (): CoverageInput => ({ month: "2026-11", timeZone: "UTC", settings: { parents: [{ label: "Dad", sourceId: "dad", sourceName: "Dad work", health: "ok" }, { label: "Mom", sourceId: "mom", sourceName: "Mom work", health: "ok" }], bufferBefore: 0, bufferAfter: 0 }, workEvents: [[event("d", "dad", "09:00", "17:00")], [event("m", "mom", "10:00", "15:00")]], existing: [], draft: { shifts: [] }, lineage: {} });
const gaps = (i: CoverageInput) => confirmedCoverageGaps(computeScheduleCoverage(i), i.settings, i.month);

describe("confirmed inline schedule coverage gaps", () => {
  it("flags only uncovered parent overlap with configured buffers", () => {
    const i = input(); i.settings.bufferBefore = 30; i.settings.bufferAfter = 15;
    expect(gaps(i)[date]?.uncovered).toEqual([[570, 915]]);
    expect(gaps(i)["2026-11-03"]).toBeUndefined();
  });
  it("fully covered days have no indicator", () => {
    const i = input(); i.existing = [existing]; expect(gaps(i)).toEqual({});
  });
  it("marks only fully covered days as covered, never days without a need", () => {
    const i = input(); i.existing = [existing];
    const covered = confirmedCoveredDays(computeScheduleCoverage(i), i.settings);
    expect(Object.keys(covered)).toEqual([date]);
    i.existing = [];
    expect(confirmedCoveredDays(computeScheduleCoverage(i), i.settings)).toEqual({});
    i.existing = [existing]; i.settings.parents[0].health = "stale";
    expect(confirmedCoveredDays(computeScheduleCoverage(i), i.settings)).toEqual({});
  });
  it("formats shift times compactly", () => {
    expect([compactClock("07:15"), compactClock("17:00"), compactClock("00:00")]).toEqual(["7:15a", "5p", "12a"]);
  });
  it("keeps multiple parent work intervals separate for stacked rows", () => {
    const day = { label: "Dad", intervals: [[480, 720], [840, 1020]] as [number, number][], unavailable: false, manualReview: false };
    expect(workHourTimeRanges(day)).toEqual(["8a–12p", "2p–5p"]);
    expect(workHourTimes(day)).toBe("8a–12p, 2p–5p");
  });
  it("latest unpublished edit replaces its original coverage", () => {
    const i = input(); i.existing = [existing]; i.draft.shifts = [proposal];
    expect(gaps(i)[date]?.uncovered).toEqual([[720, 900]]);
    i.draft.shifts = [{ ...proposal, end: "15:00" }]; expect(gaps(i)).toEqual({});
  });
  it("moving an unpublished shift uncovers the original date", () => {
    const i = input(); i.existing = [existing]; i.draft.shifts = [{ ...proposal, date: "2026-11-03", end: "15:00" }];
    expect(gaps(i)[date]?.uncovered).toEqual([[600, 900]]);
  });
  it("No Childcare Needed suppresses the red gap", () => {
    const i = input(); i.draft.coverage = { ignored: [], noCare: [date] }; expect(gaps(i)).toEqual({});
  });
  it.each(["hidden", "unavailable", "stale", "incomplete", "missing"] as const)("%s calendars cannot produce confirmed red gaps", health => {
    const i = input(); i.settings.parents[0].health = health; expect(gaps(i)).toEqual({});
  });
  it("an unverified import range still shows a specific visible gap", () => {
    const i = input(); i.settings.parents[0].range = null; expect(Object.keys(gaps(i)).length).toBeGreaterThan(0);
    i.settings.parents[0].range = { from: "2026-11-01", to: "2026-11-15" }; expect(Object.keys(gaps(i)).length).toBeGreaterThan(0);
  });
  it("all-day ambiguity suppresses a red gap on that date", () => {
    const i = input(); i.workEvents[0].push(event("all-day", "dad", "00:00", "23:59", true)); expect(gaps(i)).toEqual({});
  });
  it("unassigned draft shifts do not confirm coverage", () => {
    const i = input(); i.draft.shifts = [{ ...proposal, existing: undefined, end: "15:00", assignment: { kind: "none" } }];
    expect(gaps(i)[date]?.unassignedOnly).toEqual([[600, 900]]);
  });
  it("pending deletion removes coverage and undo restores it", () => {
    const i = input(); i.existing = [existing]; i.draft.removals = [{ ...proposal, end: "15:00" }];
    expect(gaps(i)[date]?.uncovered).toEqual([[600, 900]]);
    i.draft.removals = []; expect(gaps(i)).toEqual({});
  });
  it("published replacement identities cannot leave stale duplicate coverage", () => {
    const i = input(); i.existing = [{ ...existing, eventId: "replacement", key: "replacement-key" }];
    i.workEvents = [[event("d", "dad", "09:00", "17:00")], [event("m", "mom", "10:00", "15:00")]];
    i.draft.shifts = [{ ...proposal, existing: undefined, assignment: { kind: "none" } }];
    const result = computeScheduleCoverage(i, { proposal: "replacement" });
    expect(result.days.find(d => d.date === date)?.uncovered).toEqual([[600, 900]]);
  });
});

describe("parent work badge member resolution", () => {
  const members = [
    { id: "brendan", name: "Brendan", initial: "D", color: "teal", role: "parent", active: true },
    { id: "megan", name: "Megan", initial: "M", color: "sage", role: "parent", active: true },
  ] as FamilyMember[];
  const sources = [
    { id: "brendan-work", subscription_member_id: null },
    { id: "megan-work", subscription_member_id: null },
  ] as CalendarSource[];

  it("uses the configured D/M parent initials when imported calendars have no member link", () => {
    expect(resolveParentMember("Dad", "brendan-work", sources, members)?.color).toBe("teal");
    expect(resolveParentMember("Mom", "megan-work", sources, members)?.color).toBe("sage");
  });
  it("prefers a stable calendar-member link and rejects ambiguous initials", () => {
    const linked = [{ ...sources[0]!, subscription_member_id: "megan" }];
    expect(resolveParentMember("Dad", "brendan-work", linked, members)?.id).toBe("megan");
    expect(resolveParentMember("Dad", null, sources, [members[0]!, { ...members[1]!, initial: "D" }])).toBeUndefined();
  });
});
describe("toolbar coverage summary", () => {
  it("counts days with coverage gaps", () => {
    const i = input();
    expect(coverageSummary(computeScheduleCoverage(i), i.settings)).toEqual({ kind: "gaps", days: Object.keys(gaps(i)).length });
  });
  it("reports all covered only when every needed day is covered", () => {
    const i = input(); i.workEvents = [[event("d", "dad", "10:00", "15:00")], [event("m", "mom", "10:00", "15:00")]]; i.existing = [existing];
    expect(coverageSummary(computeScheduleCoverage(i), i.settings)).toEqual({ kind: "covered" });
  });
  it("is not checked when work calendar data is incomplete", () => {
    const i = input(); i.settings.parents[1].health = "stale";
    expect(coverageSummary(computeScheduleCoverage(i), i.settings)).toEqual({ kind: "unchecked" });
  });
  it("is not checked when an all-day work event needs review", () => {
    const i = input(); i.workEvents = [[event("d", "dad", "00:00", "23:59", true)], []];
    expect(coverageSummary(computeScheduleCoverage(i), i.settings)).toEqual({ kind: "unchecked" });
  });
});
