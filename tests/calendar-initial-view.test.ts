import { describe, expect, it } from "vitest";
import { isPhoneLandscapeViewport } from "@/hooks/use-mobile";

import {
  DEFAULT_PREFERENCES,
  PREFERENCES_CACHE_KEY,
  defaultViewForScreen,
  defaultViewPatch,
  parseCachedPreferences,
  resolveInitialCalendarView,
} from "@/lib/calendar-initial-view";

describe("cached preferences are available on first paint", () => {
  it("reads a saved Day default out of the cache payload", () => {
    const raw = JSON.stringify({ weekStart: 1, defaultView: "day" });
    expect(PREFERENCES_CACHE_KEY).toBe("ofc:user-preferences");
    expect(parseCachedPreferences(raw)).toEqual({ weekStart: 1, defaultView: "day" });
  });

  it("ignores empty, malformed or unknown payloads", () => {
    expect(parseCachedPreferences(null)).toBeNull();
    expect(parseCachedPreferences("{")).toBeNull();
    expect(parseCachedPreferences(JSON.stringify({ defaultView: "year" }))).toBeNull();
  });

  it("fills missing fields from the defaults", () => {
    expect(parseCachedPreferences(JSON.stringify({ defaultView: "week" }))).toEqual({
      weekStart: DEFAULT_PREFERENCES.weekStart,
      defaultView: "week",
    });
  });
});

describe("phone landscape detection", () => {
  it("supports modern phones without capturing short desktop or tablet windows", () => {
    expect(isPhoneLandscapeViewport(844, 390, true)).toBe(true);
    expect(isPhoneLandscapeViewport(956, 440, true)).toBe(true);
    expect(isPhoneLandscapeViewport(1280, 580, false)).toBe(false);
    expect(isPhoneLandscapeViewport(1024, 580, true)).toBe(false);
    expect(isPhoneLandscapeViewport(844, 390, false)).toBe(false);
  });
});

describe("resolveInitialCalendarView", () => {
  it("renders the saved Day view first, never Month", () => {
    for (const [isPhoneScreen, isLandscape] of [
      [false, false],
      [false, true],
      [true, false],
      [true, true],
    ] as const) {
      expect(
        resolveInitialCalendarView({ defaultView: "day", isPhoneScreen, isLandscape }),
      ).toBe("day");
    }
  });

  it("keeps a saved Week default on desktop and phone landscape", () => {
    expect(
      resolveInitialCalendarView({ defaultView: "week", isPhoneScreen: false, isLandscape: false }),
    ).toBe("week");
    expect(
      resolveInitialCalendarView({ defaultView: "week", isPhoneScreen: true, isLandscape: true }),
    ).toBe("week");
  });

  it("keeps a saved 3-Day (Week) default on a portrait phone", () => {
    expect(
      resolveInitialCalendarView({
        defaultView: "week",
        isPhoneScreen: true,
        isLandscape: false,
        portraitView: "day",
      }),
    ).toBe("week");
  });

  it("falls back to the portrait selection until the preference is known", () => {
    expect(
      resolveInitialCalendarView({ defaultView: null, isPhoneScreen: true, isLandscape: false }),
    ).toBe("month");
  });
});

describe("separate phone and larger-screen defaults", () => {
  it("keeps an existing user's saved view on both sizes until a phone default is chosen", () => {
    const existing = parseCachedPreferences(JSON.stringify({ weekStart: 1, defaultView: "week" }));
    expect(existing).toEqual({ weekStart: 1, defaultView: "week" });
    expect(defaultViewForScreen(existing!, true)).toBe("week");
    expect(defaultViewForScreen(existing!, false)).toBe("week");
  });

  it("saving on a phone changes only the phone default", () => {
    const prefs = { defaultView: "week" as const };
    const next = { ...prefs, ...defaultViewPatch(prefs, true, "day") };
    expect(defaultViewForScreen(next, true)).toBe("day");
    expect(defaultViewForScreen(next, false)).toBe("week");
  });

  it("saving on a larger screen leaves the phone on the view it already used", () => {
    const inherited = { defaultView: "day" as const };
    const first = { ...inherited, ...defaultViewPatch(inherited, false, "month") };
    expect(defaultViewForScreen(first, false)).toBe("month");
    expect(defaultViewForScreen(first, true)).toBe("day");

    const chosen = { defaultView: "month" as const, mobileDefaultView: "week" as const };
    const second = { ...chosen, ...defaultViewPatch(chosen, false, "day") };
    expect(second).toEqual({ defaultView: "day", mobileDefaultView: "week" });
  });

  it("reads a cached phone default and drops an unknown one", () => {
    expect(
      parseCachedPreferences(JSON.stringify({ weekStart: 0, defaultView: "month", mobileDefaultView: "day" })),
    ).toEqual({ weekStart: 0, defaultView: "month", mobileDefaultView: "day" });
    expect(
      parseCachedPreferences(JSON.stringify({ weekStart: 0, defaultView: "month", mobileDefaultView: "year" })),
    ).toEqual({ weekStart: 0, defaultView: "month" });
  });
});
