import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { AgendaView } from "@/components/AgendaView";
import { MobileMonthView } from "@/components/MobileMonthView";
import type { CalendarEvent } from "@/lib/family-data";

vi.mock("@/lib/calendar-store", () => ({
  useCalendar: () => ({
    openOccurrence: () => undefined,
    categoryAppearanceFor: () => ({ label: "Work", swatch: "bg-work", soft: "bg-work-soft" }),
    family: null,
    workTimeZone: undefined,
    memberById: {},
    members: [],
    styleFor: () => ({ badge: "", soft: "", ring: "", dot: "" }),
  }),
}));

vi.mock("@/components/useReschedule", () => ({
  useReschedule: () => ({
    dragProps: () => ({}),
    dropProps: () => ({}),
    draggingKey: null,
    dialog: null,
  }),
}));

vi.mock("@/hooks/use-long-press", () => ({ useLongPress: () => ({}) }));

const selectedDay = new Date(2026, 0, 15);

function eventOn(day: string, title: string): CalendarEvent {
  return {
    id: title,
    family_id: "family",
    calendar_source_id: null,
    display_mode: "events",
    read_only: false,
    title,
    start_at: `${day}T09:00:00`,
    end_at: `${day}T10:00:00`,
    all_day: false,
    location: null,
    notes: null,
    event_type: "work",
    recurrence_rule: null,
    recurrence_until: null,
    excluded_dates: [],
    category_id: null,
    external_event_id: null,
    external_recurring_event_id: null,
    participants: [],
    member_ids: [],
    needs_family_assignment: false,
  };
}

function renderAgenda({
  events,
  loading = false,
  connectedLoading = false,
  loadError = false,
}: {
  events: CalendarEvent[];
  loading?: boolean;
  connectedLoading?: boolean;
  loadError?: boolean;
}) {
  return renderToStaticMarkup(createElement(AgendaView, {
    anchor: selectedDay,
    events,
    selectedMembers: [],
    days: 1,
    loading,
    connectedLoading,
    loadError,
  }));
}

function renderMobileMonth({
  events,
  loading = false,
  connectedLoading = false,
  loadError = false,
}: {
  events: CalendarEvent[];
  loading?: boolean;
  connectedLoading?: boolean;
  loadError?: boolean;
}) {
  return renderToStaticMarkup(createElement(MobileMonthView, {
    selectedDay,
    events,
    selectedMembers: [],
    onSelectDay: () => undefined,
    onNavigate: () => undefined,
    weekStartsOn: 1,
    loading,
    connectedLoading,
    loadError,
  }));
}

describe("caregiver agenda connected loading", () => {
  it("shows AgendaView loading when only another date has private events", () => {
    const html = renderAgenda({
      events: [eventOn("2026-01-16", "Private shift")],
      connectedLoading: true,
    });
    expect(html).toContain("animate-pulse");
    expect(html).not.toContain("Nothing scheduled");
  });

  it("keeps selected-day private events visible while connected data is pending", () => {
    const html = renderAgenda({
      events: [eventOn("2026-01-15", "Private shift")],
      connectedLoading: true,
    });
    expect(html).toContain("Private shift");
    expect(html).not.toContain("animate-pulse");
    expect(html).not.toContain("Nothing scheduled");
  });

  it("shows AgendaView empty state after connected data has loaded", () => {
    const html = renderAgenda({ events: [] });
    expect(html).toContain("Nothing scheduled");
    expect(html).not.toContain("animate-pulse");
  });

  it("shows newly arrived connected events normally", () => {
    const html = renderAgenda({ events: [eventOn("2026-01-15", "Family event")] });
    expect(html).toContain("Family event");
    expect(html).not.toContain("animate-pulse");
    expect(html).not.toContain("Nothing scheduled");
  });

  it("preserves AgendaView error presentation", () => {
    const html = renderAgenda({ events: [], loadError: true });
    expect(html).toContain("Couldn’t load events");
    expect(html).not.toContain("Nothing scheduled");
    expect(html).not.toContain("animate-pulse");
  });
});

describe("caregiver mobile month connected loading", () => {
  it("shows loading when only another date has private events", () => {
    const html = renderMobileMonth({
      events: [eventOn("2026-01-16", "Private shift")],
      connectedLoading: true,
    });
    expect(html).toContain("Loading events…");
    expect(html).not.toContain("Nothing scheduled");
  });

  it("keeps selected-day private events visible while connected data is pending", () => {
    const html = renderMobileMonth({
      events: [eventOn("2026-01-15", "Private shift")],
      connectedLoading: true,
    });
    expect(html).toContain("Private shift");
    expect(html).not.toContain("Loading events…");
    expect(html).not.toContain("Nothing scheduled");
  });

  it("shows the empty state after connected data has loaded", () => {
    const html = renderMobileMonth({ events: [] });
    expect(html).toContain("Nothing scheduled");
    expect(html).not.toContain("Loading events…");
  });

  it("shows newly arrived connected events normally", () => {
    const html = renderMobileMonth({ events: [eventOn("2026-01-15", "Family event")] });
    expect(html).toContain("Family event");
    expect(html).not.toContain("Loading events…");
    expect(html).not.toContain("Nothing scheduled");
  });

  it("preserves the error presentation", () => {
    const html = renderMobileMonth({ events: [], loadError: true });
    expect(html).toContain("Couldn’t load events");
    expect(html).not.toContain("Nothing scheduled");
    expect(html).not.toContain("Loading events…");
  });
});
