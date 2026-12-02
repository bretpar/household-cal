import { describe, expect, it } from "vitest";
import { TZDate } from "@date-fns/tz";
import { expandOccurrences, type CalendarEvent } from "@/lib/family-data";

describe("family-attached caregiver time zone", () => {
  it("repeats a household shift at the family's wall-clock time, not the device's", () => {
    const tz = "America/Los_Angeles";
    const event = { id: "s1", family_id: "f", title: "Babysitter", start_at: "2026-12-03T16:00:00.000Z", end_at: "2026-12-04T01:00:00.000Z",
      all_day: false, recurrence_rule: "FREQ=WEEKLY", recurrence_until: null, excluded_dates: [], member_ids: [], participants: [], work_timezone: tz } as unknown as CalendarEvent;
    const occ = expandOccurrences([event], new TZDate(2026, 11, 10, tz), new TZDate(2026, 11, 11, tz));
    expect(occ.map(o => new Date(o.start.getTime()).toISOString())).toEqual(["2026-12-10T16:00:00.000Z"]);
    expect(new Date(occ[0]!.end.getTime()).toISOString()).toBe("2026-12-11T01:00:00.000Z");
  });
});
