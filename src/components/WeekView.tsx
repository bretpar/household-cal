import type { DragEvent, Ref } from "react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { addDays, format, isSameDay } from "date-fns";
import { Baby } from "lucide-react";

import { cn } from "@/lib/utils";
import { isNativeApp } from "@/lib/native-auth";
import { useCalendar } from "@/lib/calendar-store";
import { MemberBadgeRow } from "@/components/MemberBadge";
import { eventAccentClass, eventTintClass } from "@/lib/event-colors";
import { CalendarEventContent } from "@/components/CalendarEventContent";
import {
  CALENDAR_SCALES,
  CALENDAR_TOKENS,
  EVENT_TEXT_SCALE,
  heightForOccurrence,
  isDayBlock,
  layoutBackground,
  layoutTimedEvents,
  planEventContent,
  topForTime,
  type CalendarScale,
} from "@/lib/calendar-layout";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useReschedule } from "@/components/useReschedule";
import { useTimeGridDrag } from "@/hooks/use-time-grid-drag";

import {
  expandOccurrences,
  copyCalendarDate,
  formatTimeRange,
  isChildcare,
  isCoverage,
  occurrenceMatchesFilter,
  type CalendarEvent,
  type MemberId,
  type Occurrence,
} from "@/lib/family-data";

const DAY_START = CALENDAR_TOKENS.dayStartHour;
const DAY_END = CALENDAR_TOKENS.dayEndHour;
const SNAP_MINUTES = CALENDAR_TOKENS.snapMinutes;
/** Horizontal padding of the event area inside a day column. */
const AREA_INSET_PX = 6;

const topFor = topForTime;
const heightFor = heightForOccurrence;

/** "8a" / "12p" style hour label for the shared time gutter. */
function hourLabel(hour: number): string {
  const at = new Date();
  at.setHours(hour, 0, 0, 0);
  return format(at, "ha").toLowerCase().replace("m", "");
}


export function WeekView({
  anchor,
  events,
  selectedMembers,
  days = 7,
  onCreateRange,
  bare = false,
  fill = false,
  active = true,
  onTimelineScroll,
  onEventDragChange,
  recenterSignal = 0,
  dayWidth,
  scrollHostRef,
  scaleDays,
  snapDays = false,
}: {
  anchor: Date;
  events: CalendarEvent[];
  selectedMembers: MemberId[];
  days?: number;
  /** press-and-hold on empty grid space; only when the user may create events */
  onCreateRange?: ((start: Date, end: Date) => void) | undefined;
  /** render without the card frame (parent supplies a stationary one) */
  bare?: boolean;
  /** fill the parent's height; only the hourly timeline scrolls */
  fill?: boolean;
  /** only the visible page may choose an automatic initial hour */
  active?: boolean;
  /** keeps pre-rendered neighbouring timelines at the same vertical position */
  onTimelineScroll?: ((scrollTop: number, source: HTMLDivElement) => void) | undefined;
  /** true while a long-pressed event is being dragged, so the pager stands down */
  onEventDragChange?: ((dragging: boolean) => void) | undefined;
  /** increment to re-position the timeline around the current time (Today button) */
  recenterSignal?: number | undefined;
  /**
   * Continuous day-strip mode: each day column gets this fixed pixel width and
   * the whole view becomes one horizontally scrollable track of day columns.
   */
  dayWidth?: number | undefined;
  /** the horizontal scroll surface for day-strip mode */
  scrollHostRef?: Ref<HTMLDivElement> | undefined;
  /** how many day columns are visible at once (typography scale in strip mode) */
  scaleDays?: number | undefined;
  /** Mobile strip: native horizontal snapping, with the hour gutter excluded. */
  snapDays?: boolean;

}) {

  const { openOccurrence, categoryAppearanceFor, sources, workTimeZone } = useCalendar();
  const { dragProps, dropProps, draggingKey, requestMove, dialog } = useReschedule();
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState(0);

  const sourceName = (id: string | null) => sources.find((s) => s.id === id)?.name ?? "Coverage";
  /**
   * Childcare joins the soft care-coverage layer instead of competing as a card.
   * All-day entries never join it: they own a whole calendar date, so they
   * belong in the all-day band rather than the hourly grid.
   */
  const isCareLayer = (o: Occurrence) =>
    !o.event.all_day && (isCoverage(o.event) || isChildcare(o.event));

  /**
   * The event's own title is the label. The source calendar name is only a
   * fallback for a genuinely untitled event, so a Google event called
   * "Michelle" never renders as "Babysitter Calendar".
   */
  const careLabel = (o: Occurrence) =>
    o.event.title.trim() || sourceName(o.event.calendar_source_id);
  /** Rolling window: the selected date is always the left-most column. */
  const visibleColumns = scaleDays ?? days;
  /**
   * Phone portrait 3-Day shows three narrow columns, so it runs the denser
   * vertical scale; every other view keeps the shared one.
   */
  const scale: CalendarScale =
    visibleColumns === 3 ? CALENDAR_SCALES.dense : CALENDAR_SCALES.default;
  const hourPx = scale.hourPx;
  const start = anchor;
  const columns: Date[] = Array.from({ length: days }, (_, i) => addDays(start, i));
  const occurrences = expandOccurrences(events, columns[0]!, addDays(columns[days - 1]!, 1));
  const hours = Array.from({ length: DAY_END - DAY_START }, (_, i) => DAY_START + i);

  // Available space — not the device — decides card geometry and text density.
  useLayoutEffect(() => {
    const el = trackRef.current;
    if (!el) return;
    const measure = () => setMeasuredWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);


  /** Pointer position inside a day column -> snapped start time on that day. */
  const startFromDrop = (day: Date, e: DragEvent<HTMLElement>): Date => {
    const rect = e.currentTarget.getBoundingClientRect();
    const minutesFromTop = ((e.clientY - rect.top) / hourPx) * 60;
    const total = Math.max(
      0,
      Math.min(DAY_END * 60 - SNAP_MINUTES, minutesFromTop),
    );
    const snapped = Math.round(total / SNAP_MINUTES) * SNAP_MINUTES;
    const next = copyCalendarDate(day);
    next.setHours(Math.floor(snapped / 60), snapped % 60, 0, 0);
    return next;
  };

  // Press-and-hold to lift a preview block: empty space creates a 1-hour draft,
  // an existing event lifts itself keeping its duration. Release opens the form.
  const occurrenceByKey = new Map(occurrences.map((o) => [o.key, o]));
  const { ghost, columnProps, dragging } = useTimeGridDrag({
    enabled: Boolean(onCreateRange),
    hourPx,
    dayStartHour: DAY_START,
    dayEndHour: DAY_END,
    snapMinutes: SNAP_MINUTES,
    resolveOccurrence: (key) => occurrenceByKey.get(key),
    scrollContainerRef: scrollRef,
    onDragStateChange: onEventDragChange,
    // Coverage is now an explicit small label zone, so every type shares one hold timing.
    onCreate: (start, end) => onCreateRange?.(start, end),
    // Releasing commits the new time straight away (recurring events still ask scope).
    onMove: (occurrence, start) => requestMove(occurrence, start),
  });


  const ghostTimes = ghost
    ? (() => {
        const start = copyCalendarDate(ghost.day);
        start.setHours(Math.floor(ghost.startMinutes / 60), ghost.startMinutes % 60, 0, 0);
        const end = copyCalendarDate(start, start.getTime() + ghost.durationMinutes * 60000);
        return { start, end, label: formatTimeRange(start, end, false) };
      })()
    : null;

  /** Day-block / all-day chips keep their time of day and only change day. */
  const sameTimeOn = (day: Date, occurrence: Occurrence): Date => {
    const next = copyCalendarDate(day);
    next.setHours(occurrence.start.getHours(), occurrence.start.getMinutes(), 0, 0);
    return next;
  };

  const currentTime = () => workTimeZone ? copyCalendarDate(anchor, Date.now()) : new Date();
  const [now, setNow] = useState(currentTime);


  useEffect(() => {
    setNow(currentTime());
    const interval = setInterval(() => setNow(currentTime()), 60_000);
    return () => clearInterval(interval);
  }, [workTimeZone, anchor]);

  // Position the timeline so the first visible time is ~1 hour before the
  // current local time, clamped to the end of the day (never past 11:59 PM,
  // never blank space below). Runs once when this view is first entered;
  // afterwards the user's manual scroll position is preserved across date
  // changes and horizontal swipes. Pressing Today bumps recenterSignal.
  const didAutoPosition = useRef(false);
  const positionNearNow = useCallback(() => {
    const el = scrollRef.current;
    if (!el || el.clientHeight === 0) return false;
    didAutoPosition.current = true;
    // The native Day strip scrolls its date/all-day header with the timeline.
    // Include that header in the target, unlike the standalone timeline host.
    const content = el.querySelector<HTMLElement>(".calendar-day-timeline-content");
    const timelineStart = isNativeApp() && (scaleDays ?? days) === 1 && dayWidth && content
      ? content.getBoundingClientRect().top - el.getBoundingClientRect().top + el.scrollTop
      : 0;
    const targetTop = timelineStart + topFor(currentTime(), scale) - hourPx;
    const maxScroll = el.scrollHeight - el.clientHeight;
    el.scrollTo({ top: Math.max(0, Math.min(maxScroll, targetTop)), behavior: "auto" });
    return true;
  }, [dayWidth, days, scaleDays, workTimeZone, anchor]);

  // Initial open / entering this timed view: position before paint; when the
  // timeline is hidden or unmeasured, retry once it gains dimensions.
  useLayoutEffect(() => {
    if (!active || didAutoPosition.current) return;
    if (positionNearNow()) return;
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (didAutoPosition.current || positionNearNow()) observer.disconnect();
    });
    observer.observe(el);
    const markManual = () => {
      // Horizontal strip alignment is not a user-chosen vertical position.
      if (isNativeApp() && (el.clientHeight === 0 || el.scrollTop === 0)) return;
      didAutoPosition.current = true;
      el.removeEventListener("scroll", markManual);
    };
    el.addEventListener("scroll", markManual);
    return () => { observer.disconnect(); el.removeEventListener("scroll", markManual); };
  }, [active, positionNearNow]);

  // Explicit recenter when the user presses Today.
  useEffect(() => {
    if (!active || recenterSignal === 0) return;
    positionNearNow();
  }, [recenterSignal, active, positionNearNow]);

  const todayColumnIndex = columns.findIndex((day) => isSameDay(day, now));
  const nowTop = topFor(now, scale);

  // Day-strip mode: fixed-width day columns inside one horizontal scroll host.
  const strip = dayWidth != null && dayWidth > 0;
  const gutterPx =
    visibleColumns === 3 ? CALENDAR_TOKENS.gutter.compact : CALENDAR_TOKENS.gutter.default;
  const gridTemplate = strip
    ? `${gutterPx}px repeat(${days}, ${dayWidth}px)`
    : `${gutterPx}px repeat(${days}, minmax(0,1fr))`;
  const trackWidth = strip ? gutterPx + days * dayWidth : undefined;
  const gutterClass = strip ? "sticky left-0 z-30 bg-surface" : "";
  /** Width of one day column, and of the event area inside it. */
  const columnWidth = strip
    ? dayWidth
    : measuredWidth > 0
      ? Math.max(0, (measuredWidth - gutterPx) / days)
      : 0;
  const areaWidth = Math.max(40, (columnWidth || 160) - AREA_INSET_PX);
  const bandScale = EVENT_TEXT_SCALE[areaWidth >= 200 ? "regular" : "compact"];


  // In strip mode a single element scrolls both axes, so the sticky hour gutter
  // and sticky day headers stay pinned to the viewport instead of the wide track.
  const setStripHost = (node: HTMLDivElement | null) => {
    trackRef.current = node;
    scrollRef.current = strip ? node : scrollRef.current;
    if (typeof scrollHostRef === "function") scrollHostRef(node);
    else if (scrollHostRef && typeof scrollHostRef === "object")
      (scrollHostRef as { current: HTMLDivElement | null }).current = node;
  };
  const trackScroll = (event: { currentTarget: HTMLDivElement }) => {
    if (!isNativeApp() || (event.currentTarget.clientHeight > 0 && event.currentTarget.scrollTop > 0)) {
      didAutoPosition.current = true;
    }
    onTimelineScroll?.(event.currentTarget.scrollTop, event.currentTarget);
  };

  return (
    <>
      {dialog}
      <div
        ref={setStripHost}
        data-calendar-visible-days={visibleColumns}

        onScroll={strip ? trackScroll : undefined}
        style={strip ? {
          // Mobile strip: the day-strip gesture controller owns both axes, so the
          // browser never pans diagonally; desktop keeps native pan-y.
          touchAction: dragging || snapDays ? "none" : "pan-y",
          scrollSnapType: snapDays && !dragging ? "x mandatory" : undefined,
          scrollPaddingLeft: snapDays ? gutterPx : undefined,
        } : undefined}
        className={cn(
          "calendar-gesture-surface calendar-timeline-scroll",
          strip
            ? "min-h-0 flex-1 overflow-auto overscroll-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            : "overflow-hidden",
          fill && "flex min-h-0 flex-1 flex-col",
          !bare && "rounded-3xl border border-border-soft bg-surface shadow-soft",
        )}
      >
        <div
          className={cn(!strip && fill && "flex min-h-0 flex-1 flex-col")}
          style={trackWidth ? { width: trackWidth } : undefined}
        >
        <div className={cn("calendar-date-headers", strip && "sticky top-0 z-40 bg-surface")}>
        <div
          className="grid shrink-0 border-b border-border-soft bg-surface-muted"
          style={{ gridTemplateColumns: gridTemplate }}
        >
          <div className={cn(gutterClass, strip && "bg-surface-muted")} />

          {columns.map((day, dayIndex) => (
            <div
              key={day.toISOString()}
              data-day-snap={strip && snapDays ? dayIndex : undefined}
              style={strip && snapDays ? { scrollSnapAlign: "none start" } : undefined}
              className="px-1 py-1 text-center"
            >
              <p className="text-[10px] leading-none font-bold tracking-wide text-muted-foreground uppercase">
                {format(day, "EEE")}
              </p>
              <p
                className={cn(
                  "mx-auto mt-0.5 flex h-6 w-6 items-center justify-center rounded-full text-[13px] leading-none font-bold",
                  isSameDay(day, currentTime()) && "bg-primary text-primary-foreground",
                )}
              >
                {format(day, "d")}
              </p>
            </div>
          ))}
        </div>

        {/* all-day row */}
        <div
          className="grid shrink-0 border-b border-border-soft bg-surface"
          style={{ gridTemplateColumns: gridTemplate }}
        >
          <div
            className={cn(
              "py-1.5 pr-1 text-right text-[10px] font-semibold text-muted-foreground",
              gutterClass,
            )}
          >
            Day
          </div>

          {columns.map((day) => {
            const allDay = occurrences.filter(
              (o) =>
                isDayBlock(o) &&
                !isCareLayer(o) &&
                isSameDay(o.start, day) &&
                occurrenceMatchesFilter(o, selectedMembers),
            );
            return (
              <div
                key={day.toISOString()}
                className="min-h-7 space-y-0.5 border-l border-border-soft p-1"
                {...dropProps((_e, o) => sameTimeOn(day, o))}
              >
                {/* Background commitments (school, work): same type scale as timed
                  events, differentiated by lower contrast only. */}
                {allDay.map((o) => (
                  <button
                    key={o.key}
                    type="button"
                    {...dragProps(o)}
                    onClick={() => openOccurrence(o)}
                    className={cn(
                      "flex w-full items-center gap-1.5 px-1.5 py-px text-left opacity-80 transition-opacity hover:opacity-100",
                      CALENDAR_TOKENS.card.radius,
                      draggingKey === o.key && "opacity-40",
                      eventTintClass(categoryAppearanceFor(o.event)),
                      o.event.babysitter_needed && "ring-1 ring-inset ring-warning",
                    )}
                  >
                    <span className={cn("min-w-0 flex-1 truncate", bandScale.title)}>
                      {o.event.title}
                    </span>
                    <MemberBadgeRow ids={o.member_ids} size={bandScale.badge} />

                  </button>
                ))}
              </div>
            );
          })}
        </div>
        </div>

        <div
          ref={strip ? undefined : scrollRef}
          data-calendar-timeline={strip ? undefined : ""}
          onScroll={strip ? undefined : trackScroll}
          className={cn(
            strip
              ? "relative"
              : cn(
                  "overflow-y-auto overflow-x-hidden overscroll-y-contain",
                  fill ? "min-h-0 flex-1" : "max-h-[70vh]",
                ),
          )}
          // Vertical panning belongs to this timeline; horizontal panning must
          // reach the period carousel instead of being swallowed here.
          style={strip ? undefined : { touchAction: dragging ? "none" : "pan-y" }}

        >
          <div
            className="calendar-day-timeline-content relative grid"
            style={{ gridTemplateColumns: gridTemplate }}
          >
            <div className={cn("relative", gutterClass)}>

              {hours.map((hour) => (
                <div
                  key={hour}
                  style={{ height: hourPx }}
                  className="pr-1.5 text-right text-[10px] font-semibold text-muted-foreground"
                >
                  <span className="relative -top-1.5">{hourLabel(hour)}</span>
                </div>
              ))}
              {todayColumnIndex !== -1 && (
                <div
                  className="absolute right-0 z-20 flex -translate-y-1/2 items-center pr-1"
                  style={{ top: nowTop }}
                >
                  <span className="rounded bg-brand-coral px-1 py-0.5 text-[10px] font-bold text-white shadow-sm">
                    {format(now, "h:mm a")}
                  </span>
                </div>
              )}

              {/* Drag feedback: the snapped target time follows the finger in the
                time gutter so the exact landing time is readable at a glance. */}
              {ghost && ghostTimes && (
                <div
                  className="pointer-events-none absolute right-0 z-30 flex -translate-y-1/2 items-center pr-1"
                  style={{ top: (ghost.startMinutes / 60 - DAY_START) * hourPx }}
                  aria-hidden
                >
                  <span className="animate-scale-in rounded bg-primary px-1 py-0.5 text-[10px] font-bold text-primary-foreground shadow-md">
                    {format(ghostTimes.start, "h:mm a")}
                  </span>
                </div>
              )}
            </div>

            {columns.map((day) => {
              const dayOccurrences = occurrences.filter((o) => isSameDay(o.start, day));
              const coverage = dayOccurrences.filter((o) => isCareLayer(o));
              const visible = dayOccurrences.filter(
                (o) =>
                  !isCareLayer(o) && !isDayBlock(o) && occurrenceMatchesFilter(o, selectedMembers),
              );

              // Events the lifted block currently lands on. Lanes for existing
              // events are never recomputed mid-drag, so nothing shifts under
              // the finger — the overlap is communicated with an outline plus a
              // narrower, translucent preview that leaves them readable.
              const overlapKeys = new Set<string>();
              if (ghost && ghostTimes && isSameDay(ghost.day, day)) {
                for (const o of visible) {
                  if (o.key === ghost.occurrence?.key) continue;
                  if (o.start < ghostTimes.end && o.end > ghostTimes.start) overlapKeys.add(o.key);
                }
              }

              return (
                <div
                  key={day.toISOString()}
                  className="relative border-l border-border-soft"
                  style={{ height: hours.length * hourPx }}
                  {...dropProps((e) => startFromDrop(day, e))}
                  {...columnProps(day)}
                >
                  {hours.map((hour) => (
                    <div
                      key={hour}
                      style={{ height: hourPx }}
                      className="border-b border-border-soft/60"
                    />
                  ))}

                  {/* Live current-time indicator for today only. */}
                  {isSameDay(day, now) && (
                    <div
                      className="pointer-events-none absolute inset-x-0 z-20"
                      style={{ top: nowTop }}
                      aria-hidden
                    >
                      <div className="absolute -left-[3px] top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-brand-coral ring-2 ring-surface" />
                      <div className="h-px w-full bg-brand-coral" />
                    </div>
                  )}

                  {/* Background coverage layer (babysitter / work shifts / any
                    calendar set to Background): isolated so its internal step
                    tiers stack only against each other and can never paint over
                    foreground activity cards. */}
                  <div className="pointer-events-none absolute inset-0 isolate z-0">
                  {layoutBackground(coverage, visible, areaWidth, scale).map((bg) => {
                    const o = bg.occurrence;
                    const moving = draggingKey === o.key || ghost?.occurrence?.key === o.key;
                    const isChildcareEvent = isChildcare(o.event);
                    // Connected/imported calendars paint with their own chosen
                    // colour (automatically muted in Background mode); local
                    // household coverage keeps the coverage shading.
                    const isSubscriptionEvent = Boolean(o.event.source_color);
                    const appearance = categoryAppearanceFor(o.event);
                    const labelWidthPx = bg.labelWidth
                      ? Math.min(120, bg.widthPx)
                      : Math.max(52, bg.widthPx);
                    return (
                      <div
                        key={o.key}
                        data-occurrence-key={isChildcareEvent ? o.key : undefined}
                        {...(isChildcareEvent ? dragProps(o) : {})}
                        role="button"
                        tabIndex={0}
                        aria-label={`${careLabel(o)} ${formatTimeRange(o.start, o.end, false)}`}
                        onClick={() => openOccurrence(o)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            openOccurrence(o);
                          }
                        }}
                        className={cn(
                          "absolute right-0 border-y border-l-[3px]",
                          isSubscriptionEvent
                            ? cn(
                                "border-border-soft",
                                eventTintClass(appearance),
                              )
                            : cn(
                                "border-coverage-strong/40 border-l-coverage-strong",
                                isChildcareEvent ? "bg-coverage/45" : "bg-coverage/60",
                              ),
                          "pointer-events-auto cursor-pointer",
                          moving && "ring-2 ring-coverage-strong/70 ring-inset",
                          o.event.babysitter_needed && "outline-1 -outline-offset-1 outline-warning",
                        )}
                        style={{
                          top: bg.top,
                          height: bg.height,
                          left: `${bg.leftPct}%`,
                          width: `calc(${bg.widthPct}% - ${CALENDAR_TOKENS.card.gapPx}px)`,
                          zIndex: bg.tier,
                        }}
                      >
                        {isSubscriptionEvent ? (
                          <span
                            className={cn(
                              "pointer-events-none absolute inset-y-0 left-0 z-10",
                              CALENDAR_TOKENS.card.railWidth,
                              eventAccentClass(appearance),
                            )}
                            aria-hidden
                          />
                        ) : null}
                        <div
                          className={cn(
                            "pointer-events-none absolute inset-x-0 top-0",
                            isSubscriptionEvent ? "text-foreground" : "text-coverage-foreground",
                          )}
                          style={{ height: bg.labelHeight, width: bg.labelWidth }}
                        >
                          <CalendarEventContent
                            occurrence={o}
                            width={labelWidthPx}
                            height={bg.labelHeight}
                            muted
                            forceTime
                            title={careLabel(o)}
                          />
                        </div>
                      </div>
                    );

                  })}
                  </div>

                  {/* Foreground timed events: one shared layout engine for every
                    view and screen size. Lanes are only shared with other
                    foreground events; the background layer never takes a lane. */}
                  <div
                    className="pointer-events-none absolute inset-y-0 z-10"
                    style={{ left: 4, right: 2 }}
                  >
                    {(() => {
                      const layout = layoutTimedEvents({
                        foreground: visible,
                        coverage,
                        areaWidth,
                        scale,
                      });

                      return (
                        <>
                          {layout.overflow.map((group) => (
                            <Popover key={`more-${group.cluster}-${group.segment}`}>
                              <PopoverTrigger asChild>
                                <button
                                  type="button"
                                  className={cn(
                                    "pointer-events-auto absolute right-0 z-30 h-6 max-w-[70%] truncate border border-border-soft bg-surface px-1.5 text-xs font-semibold text-muted-foreground",
                                    CALENDAR_TOKENS.card.radius,
                                  )}
                                  style={{ top: group.top }}
                                  aria-label={`${group.hidden.length} more overlapping ${
                                    group.hidden.length === 1 ? "event" : "events"
                                  }`}
                                >
                                  +{group.hidden.length} more
                                </button>
                              </PopoverTrigger>
                              <PopoverContent
                                align="end"
                                className="pointer-events-auto z-50 w-56 p-1"
                              >
                                <ul className="space-y-0.5">
                                  {group.hidden.map((hiddenOccurrence) => (
                                    <li key={hiddenOccurrence.key}>
                                      <button
                                        type="button"
                                        className={cn("w-full rounded-md px-2 py-1.5 text-left text-xs hover:bg-muted", hiddenOccurrence.event.babysitter_needed && "ring-1 ring-inset ring-warning")}
                                        onClick={() => openOccurrence(hiddenOccurrence)}
                                      >
                                        <span className="flex items-center gap-1 font-medium">
                                          {hiddenOccurrence.event.babysitter_needed ? <Baby className="size-3 shrink-0 text-warning" aria-label="Babysitter Needed" /> : null}
                                          <span className="truncate">{hiddenOccurrence.event.title}</span>
                                        </span>
                                        <span className="block text-[11px] text-muted-foreground">
                                          {formatTimeRange(
                                            hiddenOccurrence.start,
                                            hiddenOccurrence.end,
                                            false,
                                          )}
                                        </span>

                                      </button>
                                    </li>
                                  ))}
                                </ul>
                              </PopoverContent>
                            </Popover>
                          ))}


                          {layout.foreground.map((placement) => {
                            const o = placement.occurrence;
                            const plan = planEventContent({
                              width: placement.widthPx,
                              height: placement.height,
                              badgeCount: o.member_ids.length,
                              scale,
                            });
                            const padHeight = Math.max(
                              0,
                              CALENDAR_TOKENS.tapTargetPx - heightForOccurrence(o, scale),
                            );
                            return (
                              <div
                                key={o.key}
                                data-occurrence-key={o.key}
                                {...dragProps(o)}
                                role="button"
                                tabIndex={0}
                                aria-label={`${o.event.title} ${formatTimeRange(o.start, o.end, false)}`}
                                onClick={() => openOccurrence(o)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter" || e.key === " ") {
                                    e.preventDefault();
                                    openOccurrence(o);
                                  }
                                }}
                                className={cn(
                                  "pointer-events-auto absolute cursor-pointer text-left",
                                  CALENDAR_TOKENS.card.radius,
                                  draggingKey === o.key && "opacity-40",
                                  ghost?.occurrence?.key === o.key && "opacity-30",
                                  overlapKeys.has(o.key) &&
                                    "z-20 ring-2 ring-primary/70 ring-offset-1 ring-offset-surface",
                                )}
                                style={{
                                  top: placement.top,
                                  // True visual height from the duration.
                                  height: placement.height,
                                  left: `${placement.leftPct}%`,
                                  width: `calc(${placement.widthPct}% - ${CALENDAR_TOKENS.card.gapPx}px)`,
                                  zIndex:
                                    (overlapKeys.has(o.key) || draggingKey === o.key ? 40 : 10) +
                                    placement.stackOrder,
                                }}
                              >
                                <div
                                  className={cn(
                                    "relative h-full overflow-hidden border",
                                    o.event.babysitter_needed ? "border-warning" : "border-border-soft",
                                    CALENDAR_TOKENS.card.radius,
                                    eventTintClass(categoryAppearanceFor(o.event)),
                                  )}
                                >
                                  <span
                                    className={cn(
                                      "pointer-events-none absolute inset-y-0 left-0 z-10",
                                      CALENDAR_TOKENS.card.railWidth,
                                      eventAccentClass(categoryAppearanceFor(o.event)),
                                    )}
                                    aria-hidden
                                  />
                                  {placement.showContent ? (
                                    <CalendarEventContent
                                      occurrence={o}
                                      width={placement.widthPx}
                                      height={placement.height}
                                      plan={plan}
                                    />
                                  ) : null}
                                </div>
                                {/* Real (not pseudo-element) hit area for very
                                  short events; sits under later event cards. */}
                                {placement.showContent && padHeight > 0 ? (
                                  <span
                                    className="absolute inset-x-0 block"
                                    style={{ top: placement.height, height: padHeight }}
                                    aria-hidden
                                  />
                                ) : null}
                              </div>
                            );
                          })}
                        </>
                      );
                    })()}
                  </div>


                  {/* Live drag preview: never persisted, replaced by the real form on release.
                    Long coverage shifts stay unfilled so the day is still readable. */}
                  {ghost && ghostTimes && isSameDay(ghost.day, day)
                    ? (() => {
                        const isCare = Boolean(ghost.occurrence && isCareLayer(ghost.occurrence));
                        const ghostTop = (ghost.startMinutes / 60 - DAY_START) * hourPx;
                        const snapPx = (SNAP_MINUTES / 60) * hourPx;
                        return (
                          <>
                            {/* Snap ruler: faint line for every increment the block can land on. */}
                            <div
                              className="pointer-events-none absolute inset-0 z-20 opacity-70"
                              style={{
                                backgroundImage:
                                  "repeating-linear-gradient(to bottom, hsl(var(--primary) / 0.28) 0px, hsl(var(--primary) / 0.28) 1px, transparent 1px, transparent " +
                                  snapPx +
                                  "px)",
                              }}
                              aria-hidden
                            />
                            {/* Target slot: the single increment the block will snap into. */}
                            <div
                              className="pointer-events-none absolute inset-x-0 z-20 border-y-2 border-dashed border-primary/70 bg-primary/10"
                              style={{ top: ghostTop, height: snapPx }}
                              aria-hidden
                            />
                            <div
                              className={cn(
                                "pointer-events-none absolute z-30 rounded-xl border-2 px-1.5 py-1 shadow-lg ring-2 ring-primary/40",
                                isCare
                                  ? "border-coverage-strong/80 bg-coverage/70"
                                  : "border-primary bg-primary/25",
                                // No scale transform when it lands on other
                                // events: the preview must stay exactly on the
                                // snapped row it reports.
                                overlapKeys.size === 0 && "scale-[1.03]",
                              )}
                              style={{
                                top: ghostTop,
                                height: (ghost.durationMinutes / 60) * hourPx,
                                // Sharing the slot: step aside so the events
                                // underneath stay readable while dragging.
                                left: overlapKeys.size > 0 ? "38%" : 4,
                                right: 4,
                              }}
                            >
                              <p
                                className={cn(
                                  "inline-flex max-w-full items-center gap-1 truncate rounded-full px-1.5 text-[10px] font-bold",
                                  isCare
                                    ? "bg-surface/85 text-coverage-foreground"
                                    : "text-primary",
                                )}
                              >
                                {ghost.kind === "move" && ghost.occurrence
                                  ? ghost.occurrence.event.title
                                  : "New event"}
                                <span className="font-semibold opacity-80">
                                  {ghostTimes.label}
                                </span>
                              </p>
                              <p
                                className={cn(
                                  "mt-0.5 inline-flex rounded-full bg-surface/85 px-1.5 text-[9px] font-semibold",
                                  isCare ? "text-coverage-foreground" : "text-primary",
                                )}
                              >
                                Snapping to {SNAP_MINUTES} min
                              </p>
                              {overlapKeys.size > 0 ? (
                                <p
                                  className={cn(
                                    "mt-0.5 inline-flex rounded-full bg-surface/85 px-1.5 text-[9px] font-semibold",
                                    isCare ? "text-coverage-foreground" : "text-primary",
                                  )}
                                >
                                  Overlaps {overlapKeys.size}{" "}
                                  {overlapKeys.size === 1 ? "event" : "events"}
                                </p>
                              ) : null}
                            </div>
                          </>
                        );
                      })()
                    : null}
                </div>
              );
            })}
          </div>
        </div>
        </div>
      </div>
    </>

  );
}
