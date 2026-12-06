import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  addDays,
  addMonths,
  differenceInCalendarDays,
  endOfMonth,
  format,
  startOfDay,
  startOfMonth,
  startOfWeek,
  isSameMonth,
} from "date-fns";

import { ChevronDown, ChevronLeft, ChevronRight, Menu } from "lucide-react";

import { AppShell } from "@/components/AppShell";
import { AddEventDialog } from "@/components/AddEventDialog";
import { CalendarFiltersSheet } from "@/components/CalendarFiltersSheet";
import { DayStripView } from "@/components/DayStripView";
import { MonthView } from "@/components/MonthView";
import { MobileMonthView } from "@/components/MobileMonthView";
import { MonthScrollView, type MonthScrollHandle } from "@/components/MonthScrollView";
import { QuickAddEventDialog } from "@/components/QuickAddEventDialog";
import { WeekView } from "@/components/WeekView";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { usePeriodCarousel } from "@/hooks/use-period-carousel";
import { useIsMobile } from "@/hooks/use-mobile";
import { useCalendar } from "@/lib/calendar-store";
import { consumeCalendarDayView, readCalendarAnchor, writeCalendarAnchor } from "@/lib/calendar-anchor-session";
import { getVerifiedMembership, subscribeVerifiedMembership } from "@/lib/auth-guard";
import {
  CALENDAR_VIEW_LABEL,
  useDefaultCalendarView,
  type CalendarViewMode,
} from "@/lib/calendar-view-preference";
import { resolveInitialCalendarView } from "@/lib/calendar-initial-view";
import { useWeekStart } from "@/lib/week-start-preference";
import { cn } from "@/lib/utils";
import { useCaregiver } from "@/lib/use-caregiver";

/** Landscape-only in-app navigation (header + bottom nav are hidden there). */
const LANDSCAPE_NAV = [
  { to: "/today", label: "Today" },
  { to: "/activities", label: "Activities" },
  { to: "/family", label: "Family" },
] as const;

/** Tappable date heading: opens a compact month picker anchored beneath it. */
function DateJumpPicker({
  label,
  anchor,
  onPick,
  align = "center",
  className,
}: {
  label: string;
  anchor: Date;
  onPick: (day: Date) => void;
  align?: "start" | "center" | "end";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Choose a date, currently ${label}`}
          className={cn(
            "inline-flex min-w-0 items-center justify-center gap-1 rounded-full px-2 py-0.5 transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
            className,
          )}
        >
          {/* Keyed so the text crossfades on handoff; layout never moves. */}
          <span key={label} className="inline-block truncate animate-fade-in">
            {label}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent align={align} className="w-auto p-0">
        <Calendar
          mode="single"
          selected={anchor}
          defaultMonth={anchor}
          initialFocus
          className="pointer-events-auto p-3"
          onSelect={(day) => {
            if (!day) return;
            onPick(day);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

const CAREGIVER_LANDSCAPE_NAV = [
  { to: "/today", label: "Today" },
  { to: "/timesheet", label: "Timesheet" },
  { to: "/settings", label: "Settings" },
] as const;

export const Route = createFileRoute("/_authenticated/calendar")({
  head: () => ({
    meta: [
      { title: "Calendar — Family Calendar" },
      {
        name: "description",
        content:
          "Month, week and agenda views of your household schedule with per-person filters and caregiver coverage.",
      },
      { property: "og:title", content: "Calendar — Family Calendar" },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
      {
        property: "og:description",
        content: "One shared calendar for school, activities, work and childcare.",
      },
    ],
  }),
  component: CalendarPage,
});

type ViewMode = CalendarViewMode;

function CalendarPage() {
  const { isCaregiver } = useCaregiver();
  const { events, visibleEvents, selectedMembers, canEdit, loading, loadingRange, loadError, refreshFailed, copiedEvent, startPaste, family, setVisibleRange } =
    useCalendar();
  const onPaste = canEdit && copiedEvent ? startPaste : undefined;
  // Press-and-hold creation on touch devices; the Add Event button stays the fallback.
  const [quickAdd, setQuickAdd] = useState<{
    at: Date;
    until?: Date | null;
    withTime: boolean;
  } | null>(null);
  const onCreateAt = canEdit
    ? (at: Date, withTime: boolean) => setQuickAdd({ at, withTime })
    : undefined;
  // Week/Day gestures propose a full time range from the dragged preview block.
  const onCreateRange = canEdit
    ? (at: Date, until: Date) => setQuickAdd({ at, until, withTime: true })
    : undefined;
  const isMobile = useIsMobile();
  // Read orientation/screen size synchronously so the very first render can
  // already honour the saved default view.
  const [isLandscape, setIsLandscape] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(orientation: landscape)").matches,
  );
  const [isPhoneScreen, setIsPhoneScreen] = useState(
    () =>
      typeof window !== "undefined" &&
      window.matchMedia("(max-width: 767px), (orientation: landscape) and (max-height: 600px)")
        .matches,
  );
  const [anchor, setAnchor] = useState(() => readCalendarAnchor() ?? new Date());
  // An explicit cross-screen request (e.g. tapping a Timesheet date) opens Day
  // view on the very first render, without waiting for the saved default view
  // preference to load. Consumed once here so the preference effect below
  // never re-applies over it.
  const dayViewOnMount = useRef(consumeCalendarDayView());
  const [view, setView] = useState<ViewMode>(dayViewOnMount.current ? "day" : "month");
  const portraitViewRef = useRef<Extract<ViewMode, "month" | "day">>(
    dayViewOnMount.current ? "day" : "month",
  );
  const { defaultView } = useDefaultCalendarView(family?.id ?? null);
  const { weekStart } = useWeekStart(family?.id ?? null);
  const [appliedDefault, setAppliedDefault] = useState(false);

  // Open on the user's saved default view once, without fighting later manual
  // changes. A layout effect applies it before the first paint, so a saved Day
  // view never flashes Month first.
  useLayoutEffect(() => {
    if (appliedDefault) return;
    // A Day-view request was already applied synchronously on mount; mark the
    // default as applied so a late-loading preference cannot override it.
    if (dayViewOnMount.current) {
      setAppliedDefault(true);
      return;
    }
    if (!defaultView) return;
    if (defaultView === "month" || defaultView === "day") {
      portraitViewRef.current = defaultView;
    }
    // A saved Week/3-Day default must not open on a portrait phone, where the
    // selector only offers Month and Day.
    setView(
      resolveInitialCalendarView({
        defaultView,
        isPhoneScreen,
        isLandscape,
        portraitView: portraitViewRef.current,
      }),
    );
    setAppliedDefault(true);
  }, [defaultView, appliedDefault, isPhoneScreen, isLandscape]);

  useEffect(() => {
    const orientation = window.matchMedia("(orientation: landscape)");
    const phoneScreen = window.matchMedia(
      "(max-width: 767px), (orientation: landscape) and (max-height: 600px)",
    );
    const updateOrientation = () => {
      setIsLandscape(orientation.matches);
      setIsPhoneScreen(phoneScreen.matches);
    };
    orientation.addEventListener("change", updateOrientation);
    phoneScreen.addEventListener("change", updateOrientation);
    updateOrientation();
    return () => {
      orientation.removeEventListener("change", updateOrientation);
      phoneScreen.removeEventListener("change", updateOrientation);
    };
  }, []);

  const mode: ViewMode = view;
  // On entering the phone overview, today's month starts with today selected.
  // Date taps after entry remain selected; other months keep the scoped anchor.
  useLayoutEffect(() => {
    if (!isMobile || mode !== "month") return;
    setAnchor((previous) => isSameMonth(previous, new Date()) ? new Date() : previous);
  }, [isMobile, mode]);
  const isEmpty = !loading && !loadingRange && !loadError && !refreshFailed && events.length === 0;

  // Week view is a 7-day calendar where there is room, and a 3-day calendar on
  // phones so each column is wide enough to read.
  const weekDays = isMobile && !isLandscape ? 3 : 7;

  // Continuous single-day strip: mobile Day / 3-Day and desktop Week are all one
  // long horizontal sequence of day columns behind a fixed hour rail.
  const useDayStripLayout = mode !== "month" && (isMobile || mode === "week");

  // Arrows advance one unit of the current view: a month, a full week on
  // desktop/tablet Week, three days on the phone 3-Day view, one day in Day.
  const shift = (from: Date, direction: number) => {
    if (mode === "month") return addMonths(from, direction);
    if (mode === "week") return addDays(from, weekDays * direction);
    return addDays(from, direction);
  };



  // Subtle tap on any period change; focus returns to the period region so
  // keyboard and screen-reader users land on the newly active date range.
  const periodRef = useRef<HTMLDivElement | null>(null);
  const haptic = () => navigator.vibrate?.(10);
  const focusPeriod = () => {
    requestAnimationFrame(() => periodRef.current?.focus({ preventScroll: true }));
  };

  // While an event is being dragged by finger, the horizontal pager stands down.
  const [eventDragging, setEventDragging] = useState(false);
  const eventDraggingRef = useRef(false);
  const handleEventDragChange = useCallback((dragging: boolean) => {
    eventDraggingRef.current = dragging;
    setEventDragging(dragging);
  }, []);

  // Finger-following paging: the track moves with the drag and snaps on release.
  const carousel = usePeriodCarousel({
    sensitivity: mode,
    onNavigate: haptic,
    onCommit: (direction) => setAnchor((prev) => shift(prev, direction)),
    rebaseKey: `${mode}:${anchor.getTime()}:${weekDays}`,
    isBlocked: () => eventDraggingRef.current,
  });

  // Month view is one long vertical calendar: arrows and Today scroll it
  // instead of swapping a month page.
  const monthScrollRef = useRef<MonthScrollHandle | null>(null);

  const step = (direction: 1 | -1, { focus = false }: { focus?: boolean } = {}) => {
    if (mode === "month") {
      haptic();
      if (isMobile) {
        setVisibleDate(null);
        setAnchor((previous) => {
          const next = addMonths(previous, direction);
          return isSameMonth(next, new Date()) ? new Date() : next;
        });
        return;
      }
      const from = monthScrollRef.current?.currentMonth() ?? anchor;
      monthScrollRef.current?.scrollToMonth(addMonths(from, direction));
      return;
    }
    if (useDayStripLayout) {
      haptic();
      if (focus) focusPeriod();
      console.info("[nav-diag] arrow step", {
        mode,
        direction,
        anchorBefore: anchor.getTime(),
        anchorAfter: shift(anchor, direction).getTime(),
      });
      setAnchor((prev) => shift(prev, direction));
      return;
    }
    if (carousel.busy) return;
    if (focus) focusPeriod();
    carousel.commit(direction);
  };


  const [todaySignal, setTodaySignal] = useState(0);
  const goToday = () => {
    if (mode === "month") {
      haptic();
      // Move the logical selection too, not just the scroll position: the
      // month-scroll callback reports the first of the visible month, so
      // without this the persisted date became Oct 1 and switching to Day
      // reopened the previously selected date.
      setAnchor(new Date());
      monthScrollRef.current?.scrollToToday();
      return;
    }
    if (carousel.busy) return;
    haptic();
    focusPeriod();
    setAnchor(weekStartAnchor(new Date()));
    // Re-position the timed timeline around the current time, even when the
    // anchor date was already today (no remount / no anchor change).
    setTodaySignal((n) => n + 1);
  };

  // Desktop/tablet Week opens on the containing 7-day week; from there scrolling
  // moves the strip one day at a time. The phone 3-day view starts on the
  // anchored date itself.
  function weekStartAnchor(at: Date) {
    if (mode !== "week" || isMobile) return at;
    return startOfWeek(at, { weekStartsOn: weekStart });
  }

  // Entering Week view lands on a whole week boundary (once per switch).
  useEffect(() => {
    if (mode !== "week" || isMobile) return;
    setAnchor((prev) => startOfWeek(prev, { weekStartsOn: weekStart }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, isMobile]);

  // The heading follows the visible scroll position; it never drives the strip.
  const [visibleDate, setVisibleDate] = useState<Date | null>(null);
  useEffect(() => {
    setVisibleDate(null);
  }, [mode, anchor]);

  // Remember the selected date for this session (user+household scoped). In
  // Month view the scrolled-to month counts, keeping the day when it matches.
  useEffect(() => {
    const shown =
      mode === "month" && visibleDate && !isSameMonth(visibleDate, anchor) ? visibleDate : anchor;
    writeCalendarAnchor(shown);
  }, [mode, anchor, visibleDate]);

  // If the verified user/household changes while Calendar stays mounted,
  // drop the previous scope's date and restore the new scope's saved
  // selection (or today). The persist effect above only runs after this
  // reset, so the old date is never written under the new scope.
  // scopeRef holds the verified scope the current date belongs to; a
  // temporarily unverified (null) membership leaves it untouched, and any
  // newly verified scope that differs (including null -> verified) restores.
  const scopeRef = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    const check = () => {
      const m = getVerifiedMembership();
      const key = m ? `${m.userId}:${m.family_id}` : null;
      if (scopeRef.current === undefined) {
        scopeRef.current = key;
        return;
      }
      if (key === null || key === scopeRef.current) return;
      scopeRef.current = key;
      setVisibleDate(null);
      setAnchor(readCalendarAnchor() ?? new Date());
    };
    check();
    return subscribeVerifiedMembership(check);
  }, []);

  // Report only the dates actually on screen (end exclusive); the store adds
  // fetch padding, so padding never decides whether a covered day can render.
  useEffect(() => {
    if (mode === "month") {
      const base = visibleDate ?? anchor;
      setVisibleRange(addDays(startOfMonth(base), -7), addDays(endOfMonth(base), 7));
    } else if (mode === "week") {
      setVisibleRange(anchor, addDays(anchor, weekDays));
    } else {
      setVisibleRange(anchor, addDays(anchor, 1));
    }
  }, [mode, anchor, visibleDate, weekDays, setVisibleRange]);

  // Last single day the user was looking at. Week view anchors on a week
  // boundary, so this is what Week -> Day restores instead of the week's first
  // column (which would open Sunday when the user is focused on Monday).
  const dayFocusRef = useRef<Date>(startOfDay(new Date()));
  useEffect(() => {
    if (mode === "week") return;
    dayFocusRef.current = startOfDay(anchor);
  }, [mode, anchor]);

  /** Switch view, keeping the focused calendar date rather than the week start. */
  const changeView = (next: ViewMode) => {
    if (mode === "month" && next !== "month") {
      const displayedMonth = visibleDate ?? monthScrollRef.current?.currentMonth();
      if (displayedMonth && !isSameMonth(anchor, displayedMonth)) {
        setAnchor(startOfMonth(displayedMonth));
      }
    } else if (next === "day" && mode === "week") {
      const inRange = (day: Date) => {
        const offset = differenceInCalendarDays(startOfDay(day), startOfDay(anchor));
        return offset >= 0 && offset < weekDays;
      };
      const today = startOfDay(new Date());
      const focus = inRange(today)
        ? today
        : inRange(dayFocusRef.current)
          ? dayFocusRef.current
          : startOfDay(anchor);
      setAnchor(focus);
    }
    if (next === "month" || next === "day") portraitViewRef.current = next;
    setView(next);
  };


  const labelFor = (at: Date) => {
    if (mode === "month") return format(at, "MMMM yyyy");
    if (mode !== "week") return format(at, "EEEE, MMM d");
    const to = addDays(at, weekDays - 1);
    return `${format(at, "MMM d")} – ${format(to, "MMM d")}`;
  };
  const label = labelFor(visibleDate ?? anchor);

  /** Jump straight to a picked date, keeping the current view and filters. */
  const jumpToDate = (day: Date) => {
    haptic();
    if (mode === "month") {
      setAnchor(day);
      monthScrollRef.current?.scrollToMonth(day, "smooth");
      return;
    }
    setAnchor(weekStartAnchor(day));
  };


  const viewLabel = (v: ViewMode) =>
    v === "week" && isMobile && !isLandscape ? "3 Day" : CALENDAR_VIEW_LABEL[v];
  const phoneViews: ViewMode[] = isLandscape ? ["month", "week", "day"] : ["month", "day"];


  const syncTimelineScroll = (scrollTop: number, source: HTMLDivElement) => {
    carousel.containerRef.current
      ?.querySelectorAll<HTMLDivElement>("[data-calendar-timeline]")
      .forEach((timeline) => {
        if (timeline !== source && Math.abs(timeline.scrollTop - scrollTop) > 1) {
          timeline.scrollTop = scrollTop;
        }
      });
  };

  const renderPeriod = (at: Date, active = false) =>
    mode === "month" ? (
      <MonthView
        month={at}
        events={visibleEvents}
        selectedMembers={selectedMembers}
        onPaste={onPaste}
        onCreateAt={onCreateAt}
        weekStartsOn={weekStart}
        bare
        fill={isMobile}
        onSelectDay={(day) => {
          setAnchor(day);
          setView("day");
        }}
      />
    ) : mode === "week" ? (
      <WeekView
        anchor={at}
        events={visibleEvents}
        selectedMembers={selectedMembers}
        days={weekDays}
        onCreateRange={onCreateRange}
        bare
        fill={isMobile}
        active={active}
        onTimelineScroll={syncTimelineScroll}
        onEventDragChange={handleEventDragChange}
        recenterSignal={todaySignal}
      />
    ) : isMobile ? (
      // Phone day view: only the hourly timeline scrolls, the page stays put.
      <WeekView
        anchor={at}
        events={visibleEvents}
        selectedMembers={selectedMembers}
        days={1}
        onCreateRange={onCreateRange}
        bare
        fill
        active={active}
        onTimelineScroll={syncTimelineScroll}
        onEventDragChange={handleEventDragChange}
        recenterSignal={todaySignal}
      />
    ) : (
      // Desktop day view: the hourly timeline owns vertical scrolling so the
      // wheel moves through hours instead of the page.
      <WeekView
        anchor={at}
        events={visibleEvents}
        selectedMembers={selectedMembers}
        days={1}
        onCreateRange={onCreateRange}
        bare
        fill
        active={active}
        onTimelineScroll={syncTimelineScroll}
        onEventDragChange={handleEventDragChange}
        recenterSignal={todaySignal}
      />
    );

  return (
    <AppShell fitViewport compactMobileLandscape={isPhoneScreen && isLandscape}>
      <div className="calendar-page-layout flex min-h-0 flex-1 flex-col gap-2 md:block md:space-y-4">
        {/* Desktop / tablet header — unchanged */}
        <header className="hidden grid-cols-[minmax(0,1fr)_auto] items-center gap-3 md:grid">
          <h1 className="truncate text-2xl font-bold sm:text-3xl">Calendar</h1>
          <span data-tour-target="calendar-add" className="inline-flex"><AddEventDialog defaultDate={anchor} /></span>
        </header>

        {/* Compact phone toolbar: navigation, Today and + on one row. */}
        <div className="calendar-mobile-toolbar flex shrink-0 items-center gap-1 md:hidden">
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0 rounded-full"
            aria-label={`Previous ${viewLabel(mode).toLowerCase()}`}
            onClick={() => step(-1, { focus: true })}
          >
            <ChevronLeft className="h-5 w-5" />
          </Button>
          <span className="flex min-w-0 flex-1 justify-center text-sm font-bold">
            <DateJumpPicker label={label} anchor={visibleDate ?? anchor} onPick={jumpToDate} />
          </span>
          <Button
            variant="ghost"
            size="icon"
            className="h-9 w-9 shrink-0 rounded-full"
            aria-label={`Next ${viewLabel(mode).toLowerCase()}`}
            onClick={() => step(1, { focus: true })}
          >
            <ChevronRight className="h-5 w-5" />
          </Button>
          <Button
            variant="ghost"
            className="h-9 shrink-0 rounded-full px-2.5 text-xs font-bold"
            onClick={goToday}
          >
            Today
          </Button>
          <span data-tour-target="calendar-add" className="inline-flex"><AddEventDialog defaultDate={anchor} compact /></span>
        </div>

        {/* One-row phone landscape workspace toolbar. */}
        <div className="calendar-landscape-toolbar hidden h-8 shrink-0 grid-cols-[2rem_2rem_minmax(0,1fr)_auto_5.75rem_2rem_2rem] items-center gap-1">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-8 shrink-0 rounded-full"
                aria-label="Open navigation menu"
              >
                <Menu className="h-4 w-4" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="min-w-40">
              {(isCaregiver ? CAREGIVER_LANDSCAPE_NAV : LANDSCAPE_NAV).map(({ to, label }) => (
                <DropdownMenuItem key={to} asChild>
                  <Link to={to}>{label}</Link>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          <Button
            variant="ghost"
            size="icon"
            className="h-8 w-8 shrink-0 rounded-full"
            aria-label={`Previous ${viewLabel(mode).toLowerCase()}`}
            onClick={() => step(-1, { focus: true })}
          >
            <ChevronLeft className="h-4 w-4" />
          </Button>
          <span className="flex min-w-0 flex-1 text-sm font-bold">
            <DateJumpPicker label={label} anchor={visibleDate ?? anchor} onPick={jumpToDate} align="start" />
          </span>
          <Button
            variant="ghost"
            className="h-8 shrink-0 rounded-full px-2 text-xs font-bold"
            onClick={goToday}
          >
            Today
          </Button>
          <Select
            value={mode}
            onValueChange={(next: ViewMode) => changeView(next)}

          >
            <SelectTrigger data-tour-target="calendar-views" className="h-8 w-[5.75rem] shrink-0 rounded-full border-border-soft bg-surface px-2 text-xs font-semibold shadow-none">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(["month", "week", "day"] as ViewMode[]).map((option) => (
                <SelectItem key={option} value={option}>
                  {CALENDAR_VIEW_LABEL[option]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <CalendarFiltersSheet iconOnly className="h-8 w-8 border-0 bg-transparent" />
          <span data-tour-target="calendar-add" className="inline-flex"><AddEventDialog defaultDate={anchor} compact className="h-8 w-8" /></span>
        </div>

        <div className="hidden flex-wrap items-center justify-between gap-3 md:flex">
          <div className="flex min-w-0 items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="h-10 w-10 rounded-full"
              aria-label={`Previous ${viewLabel(mode).toLowerCase()}`}
              onClick={() => step(-1, { focus: true })}
            >
              <ChevronLeft className="h-5 w-5" />
            </Button>
            {/* The header stays put: only the grid content animates. */}
            <span className="flex min-w-0 flex-1 text-base font-bold sm:text-lg">
              <DateJumpPicker label={label} anchor={visibleDate ?? anchor} onPick={jumpToDate} align="start" />
            </span>
            <Button
              variant="ghost"
              size="icon"
              className="h-10 w-10 rounded-full"
              aria-label={`Next ${viewLabel(mode).toLowerCase()}`}
              onClick={() => step(1, { focus: true })}
            >
              <ChevronRight className="h-5 w-5" />
            </Button>
            <Button
              variant="ghost"
              className="ml-1 h-9 rounded-full px-3 text-xs font-bold"
              onClick={goToday}
            >
              Today
            </Button>

          </div>

          <div className="flex items-center gap-2">
            <div data-tour-target="calendar-views" className="flex rounded-full bg-surface-muted p-1">
              {(["month", "week", "day"] as ViewMode[]).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => changeView(v)}
                  className={cn(
                    "h-9 rounded-full px-3.5 text-sm font-semibold transition-colors sm:px-4",
                    view === v ? "bg-surface text-foreground shadow-soft" : "text-muted-foreground",
                  )}
                >
                  {viewLabel(v)}
                </button>
              ))}
            </div>
            <CalendarFiltersSheet />
          </div>
        </div>

        {/* Phone view switcher + filters */}
        <div className="calendar-mobile-view-controls flex shrink-0 items-center gap-2 md:hidden">
          <div data-tour-target="calendar-views" className="flex min-w-0 flex-1 rounded-full bg-surface-muted p-1">
            {phoneViews.map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => changeView(v)}

                className={cn(
                  "h-8 flex-1 rounded-full text-xs font-semibold transition-colors",
                  view === v ? "bg-surface text-foreground shadow-soft" : "text-muted-foreground",
                )}
              >
                {viewLabel(v)}
              </button>
            ))}
          </div>
          <CalendarFiltersSheet />
        </div>

        {isEmpty ? (
          <div className="hidden rounded-3xl border border-dashed border-border bg-surface p-6 text-center md:block">
            <p className="text-base font-bold">No events yet</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {canEdit
                ? "Add your first event and it will appear across every view."
                : "Events shared with your household will show up here."}
            </p>
            {canEdit ? (
              <div className="mt-4 flex justify-center">
                <AddEventDialog defaultDate={anchor} />
              </div>
            ) : null}
          </div>
        ) : null}

        {loading || loadingRange ? (
          // Zero-height slot: the indicator overlays the surface so the
          // timeline never changes height while uncovered dates load.
          <div className="pointer-events-none relative z-10 h-0">
            <div role="status" aria-label="Loading events" className="absolute inset-x-6 top-2 flex animate-pulse items-center gap-2 rounded-full bg-surface/90 px-3 py-1">
              <div className="h-2 flex-1 rounded-full bg-secondary" />
              <span className="text-xs font-semibold text-muted-foreground">Loading events…</span>
              <div className="h-2 flex-1 rounded-full bg-secondary" />
            </div>
          </div>
        ) : loadError ? (
          <p role="status" className="mb-2 text-center text-xs font-semibold text-destructive">
            Couldn’t load events. Pull to refresh or reopen the app.
          </p>
        ) : refreshFailed ? (
          <p role="status" className="mb-2 text-center text-xs text-muted-foreground">
            Couldn't refresh — showing the last loaded events.
          </p>
        ) : null}

        {/* Announces the newly active period to screen readers on navigation. */}
        <p aria-live="polite" className="sr-only">
          {label}
        </p>
        <div
          className={cn(
            "calendar-period-surface flex min-h-0 flex-1 flex-col overflow-hidden rounded-3xl border border-border-soft bg-surface shadow-soft",
            // Desktop day-strip and the vertical month surface need a bounded
            // height so only their inner content scrolls.
            useDayStripLayout
              ? "md:h-[70vh]"
              : mode === "month"
                ? "md:h-[78vh]"
                : "md:flex md:h-[78vh] md:min-h-0 md:flex-col",
          )}
        >
        {mode === "month" ? (
          <div
            ref={periodRef}
            tabIndex={-1}
            role="group"
            aria-label={`Month view: ${label}`}
            className="flex min-h-0 flex-1 flex-col outline-none"
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                step(-1);
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                step(1);
              }
            }}
          >
            {isMobile ? (
              <MobileMonthView
                selectedDay={anchor}
                events={visibleEvents}
                selectedMembers={selectedMembers}
                onSelectDay={setAnchor}
                onNavigate={(direction) => step(direction)}
                onPaste={onPaste}
                onCreateAt={onCreateAt}
                weekStartsOn={weekStart}
                loading={loading || loadingRange}
                loadError={loadError}
              />
            ) : <MonthScrollView
              ref={monthScrollRef}
              anchor={anchor}
              events={visibleEvents}
              selectedMembers={selectedMembers}
              onPaste={onPaste}
              onCreateAt={onCreateAt}
              weekStartsOn={weekStart}
              onVisibleMonthChange={setVisibleDate}
              onSwipeMonth={(direction) => step(direction)}
              onSelectDay={(day) => {
                setAnchor(day);
                setView("day");
              }}
            />}
          </div>
        ) : useDayStripLayout ? (
          <div
            ref={periodRef}
            tabIndex={-1}
            role="group"
            aria-label={`${viewLabel(mode)} view: ${label}`}
            className="flex min-h-0 flex-1 flex-col outline-none"
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                step(-1, { focus: true });
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                step(1, { focus: true });
              }
            }}
          >
            <DayStripView
              anchor={anchor}
              onAnchorChange={setAnchor}
              visibleDays={mode === "week" ? weekDays : 1}
              events={visibleEvents}
              selectedMembers={selectedMembers}
              onCreateRange={onCreateRange}
              onEventDragChange={handleEventDragChange}
              onNavigate={haptic}
              recenterSignal={todaySignal}
              isBlocked={() => eventDraggingRef.current}
              native={!isMobile}
              onVisibleDateChange={setVisibleDate}
            />
          </div>
        ) : (

        <div
          ref={carousel.containerRef}
          className={cn(
            "relative flex min-h-0 flex-1 snap-x snap-mandatory overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
            // Event dragging owns the gesture: no day/week paging while it runs.
            eventDragging ? "touch-none overflow-x-hidden" : "overflow-x-auto",
          )}
        >

          <div
            aria-hidden
            className="pointer-events-none flex min-h-0 w-full shrink-0 snap-center [scroll-snap-stop:always] flex-col overflow-hidden"
          >
            {renderPeriod(shift(anchor, -1))}
          </div>
          <div
            ref={periodRef}
            tabIndex={-1}
            role="group"
            aria-label={`${viewLabel(mode)} view: ${label}`}
            className="flex min-h-0 w-full shrink-0 snap-center [scroll-snap-stop:always] flex-col outline-none"
            onKeyDown={(e) => {
              if (e.key === "ArrowLeft") {
                e.preventDefault();
                step(-1, { focus: true });
              } else if (e.key === "ArrowRight") {
                e.preventDefault();
                step(1, { focus: true });
              }
            }}
          >
            {renderPeriod(anchor, true)}
          </div>
          <div
            aria-hidden
            className="pointer-events-none flex min-h-0 w-full shrink-0 snap-center [scroll-snap-stop:always] flex-col overflow-hidden"
          >
            {renderPeriod(shift(anchor, 1))}
          </div>
        </div>
        )}
        </div>




      </div>

      <QuickAddEventDialog
        at={quickAdd?.at ?? null}
        until={quickAdd?.until ?? null}
        withTime={quickAdd?.withTime ?? false}
        onClose={() => setQuickAdd(null)}
      />
    </AppShell>
  );
}
