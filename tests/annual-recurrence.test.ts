import { describe, expect, it } from "vitest";
import { dayKey, expandOccurrences, localDateFromKey, type CalendarEvent } from "@/lib/family-data";
import { buildSummaryDays } from "@/lib/email-summaries/summary";
import { parseIcs } from "@/lib/ics/parse";

const zone = "America/Los_Angeles";

function event(start: string, rule = "FREQ=YEARLY", end = start): CalendarEvent {
  return {
    id: "fixture",
    title: "Trip",
    family_id: "family",
    calendar_source_id: "calendar",
    start_at: start + "T00:00:00Z",
    end_at: end + "T00:00:00Z",
    all_day: true,
    recurrence_rule: rule,
    recurrence_until: null,
    excluded_dates: [],
    participants: [],
    member_ids: [],
    location: null,
    notes: null,
    category_id: null,
    event_type: "other",
    external_event_id: null,
    external_recurring_event_id: null,
    needs_family_assignment: false,
    display_mode: "events",
    read_only: true,
  };
}

function check(e: CalendarEvent, from: string, to: string, expected: string[]) {
  const live = expandOccurrences([e], localDateFromKey(from), localDateFromKey(to));
  const email = buildSummaryDays(
    [e],
    {
      frequency: "weekly",
      startDayKey: from,
      endDayKey: to,
      periodKey: "fixture",
    },
    zone,
    [],
  );
  expect(live.map((o) => dayKey(o.start))).toEqual(expected);
  expect(email.map((d) => d.dayKey)).toEqual(expected);
}

describe("calendar and digest recurrence parity", () => {
  it("does not turn a Friday in July into every Friday", () => {
    const e = event("2026-07-03");
    check(e, "2026-12-27", "2027-01-02", []);
    check(e, "2027-07-01", "2027-07-08", ["2027-07-03"]);
    check(e, "2025-07-03", "2025-07-03", []);
  });

  it("clips a yearly ICS trip to the window and honors exceptions on its start", () => {
    const [trip] = parseIcs(
      [
        "BEGIN:VCALENDAR",
        "BEGIN:VEVENT",
        "UID:fixture",
        "SUMMARY:Trip",
        "DTSTART;VALUE=DATE:20251231",
        "DTEND;VALUE=DATE:20260103",
        "RRULE:FREQ=YEARLY;BYMONTH=12;BYMONTHDAY=31;UNTIL=20271231",
        "EXDATE;VALUE=DATE:20261231",
        "END:VEVENT",
        "END:VCALENDAR",
      ].join("\n"),
      zone,
    );
    if (!trip) throw new Error("Missing ICS fixture");
    const e = {
      ...event("2025-12-31"),
      start_at: trip.startAt,
      end_at: trip.endAt,
      recurrence_rule: trip.recurrenceRule,
      recurrence_until: trip.recurrenceUntil,
      excluded_dates: trip.excludedDates,
    };
    check(e, "2026-12-30", "2027-01-03", []);
    check(e, "2028-01-01", "2028-01-04", ["2028-01-01", "2028-01-02"]);
    check(e, "2028-12-31", "2029-01-02", []);
  });

  it("skips invalid leap dates without consuming COUNT or rolling into March", () => {
    const e = event("2024-02-29", "FREQ=YEARLY;COUNT=2");
    check(e, "2025-02-28", "2025-03-02", []);
    check(e, "2028-02-28", "2028-03-01", ["2028-02-29"]);
    check(e, "2032-02-29", "2032-02-29", []);
  });

  it("counts excluded starts and keeps the original interval", () => {
    const e = event("2024-07-03", "FREQ=YEARLY;INTERVAL=2;COUNT=3");
    e.excluded_dates = ["2026-07-03"];
    for (const year of [2026, 2027, 2030]) check(e, year + "-07-03", year + "-07-03", []);
    check(e, "2028-07-03", "2028-07-03", ["2028-07-03"]);
  });

  it("handles a leap century and skips a non-leap century", () => {
    const e = event("2000-02-29", "FREQ=YEARLY;INTERVAL=100;COUNT=2");
    check(e, "2100-02-28", "2100-03-01", []);
    check(e, "2400-02-29", "2400-02-29", ["2400-02-29"]);
    check(e, "2800-02-29", "2800-02-29", []);
  });

  it("matches ordinal weekdays and negative month days in the specified month", () => {
    const lastFriday = event("2026-07-31", "FREQ=YEARLY;BYMONTH=7;BYDAY=-1FR");
    check(lastFriday, "2027-07-23", "2027-08-06", ["2027-07-30"]);
    const firstFriday = event("2026-07-03", "FREQ=YEARLY;BYMONTH=7;BYDAY=1FR");
    check(firstFriday, "2027-07-01", "2027-07-09", ["2027-07-02"]);
    const lastDay = event("2027-02-28", "FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=-1");
    check(lastDay, "2028-02-28", "2028-03-01", ["2028-02-29"]);
  });

  it("does not invent dates for unsupported compound selectors", () => {
    const e = event("2026-07-03", "FREQ=YEARLY;BYMONTH=7,8;BYMONTHDAY=3");
    check(e, "2026-07-03", "2026-07-10", ["2026-07-03"]);
    check(e, "2027-07-03", "2027-07-10", []);
  });

  it("uses the local start date of timed annual events", () => {
    const e = {
      ...event("2026-01-01"),
      all_day: false,
      work_timezone: zone,
      start_at: "2026-01-01T03:00:00Z",
      end_at: "2026-01-01T04:00:00Z",
    };
    check(e, "2026-12-30", "2027-01-02", ["2026-12-31"]);
  });

  it.each(["FREQ=HOURLY", "FREQ=UNKNOWN", "INTERVAL=1"])(
    "keeps only the source event for %s",
    (rule) => {
      check(event("2026-07-03", rule), "2026-07-03", "2026-07-17", ["2026-07-03"]);
    },
  );

  it.each([
    ["FREQ=DAILY;INTERVAL=2;COUNT=3", ["2026-12-25", "2026-12-27", "2026-12-29"]],
    ["FREQ=WEEKLY;BYDAY=FR", ["2026-12-25", "2027-01-01"]],
    ["FREQ=MONTHLY;BYDAY=1FR", ["2027-01-01"]],
  ] as const)("preserves %s", (rule, expected) => {
    check(event("2026-12-25", rule), "2026-12-25", "2027-01-07", [...expected]);
  });
});
