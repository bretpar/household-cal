import { describe, expect, it } from "vitest";
import {
  CALENDAR_SCALES,
  heightForOccurrence,
  planEventContent,
  topForTime,
} from "@/lib/calendar-layout";
import type { CalendarEvent, Occurrence } from "@/lib/family-data";

const event = (title: string): CalendarEvent =>
  ({ title, all_day: false }) as unknown as CalendarEvent;

const occurrence = (startHour: number, endHour: number, memberCount = 1): Occurrence => ({
  key: `${startHour}-${endHour}`,
  event: event("Swim practice"),
  start: new Date(2026, 5, 10, startHour, 0, 0),
  end: new Date(2026, 5, 10, endHour, 0, 0),
  member_ids: Array.from({ length: memberCount }, (_, i) => `m${i}`) as Occurrence["member_ids"],
});

/**
 * A phone portrait 3-Day card: (390 viewport - 40 compact gutter) / 3 columns,
 * minus the 6px area inset the timeline applies inside each column.
 */
const PHONE_CARD_WIDTH = 98;

const planFor = (startHour: number, endHour: number, scale = CALENDAR_SCALES.dense) =>
  planEventContent({
    width: PHONE_CARD_WIDTH,
    height: heightForOccurrence(occurrence(startHour, endHour), scale),
    badgeCount: 1,
    scale,
  });

describe("portrait 3-Day timeline density", () => {
  it("runs a denser vertical scale than every other view", () => {
    expect(CALENDAR_SCALES.dense.hourPx).toBeLessThan(CALENDAR_SCALES.default.hourPx);
    expect(heightForOccurrence(occurrence(9, 10), CALENDAR_SCALES.dense)).toBe(36);
    expect(heightForOccurrence(occurrence(9, 10), CALENDAR_SCALES.default)).toBe(45);
  });

  it("keeps the time range readable on a one-hour phone card", () => {
    const plan = planFor(9, 10);
    expect(plan.scale).toBe("compact");
    expect(plan.showTime).toBe(true);
  });

  it("shows family initials once the card has room for them", () => {
    const plan = planFor(9, 11);
    expect(plan.showTime).toBe(true);
    expect(plan.showBadges).toBe(true);
  });

  it("never promises initials the card cannot render", () => {
    expect(planFor(9, 10).showBadges).toBe(false);
  });

  it("leaves the shared scale's content rules untouched", () => {
    const oneHour = heightForOccurrence(occurrence(9, 10), CALENDAR_SCALES.default);
    expect(
      planEventContent({ width: PHONE_CARD_WIDTH, height: oneHour, badgeCount: 1 }).showBadges,
    ).toBe(false);
    expect(
      planEventContent({ width: 140, height: oneHour, badgeCount: 1 }).showBadges,
    ).toBe(true);
    expect(topForTime(new Date(2026, 5, 10, 9, 0, 0))).toBe(9 * CALENDAR_SCALES.default.hourPx);
  });
});
