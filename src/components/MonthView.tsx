import { useEffect, useRef, useState } from "react";
import {
  addDays,
  endOfMonth,
  endOfWeek,
  format,
  isSameDay,
  isSameMonth,
  startOfMonth,
  startOfWeek,
} from "date-fns";
import { Baby, ClipboardPaste } from "lucide-react";

import { cn } from "@/lib/utils";
import { eventAccentClass } from "@/lib/event-colors";
import { EventPill } from "@/components/EventCard";
import { calendarIconComponent } from "@/lib/calendar-icons";
import { useCalendar } from "@/lib/calendar-store";
import { useReschedule } from "@/components/useReschedule";
import { useLongPress } from "@/hooks/use-long-press";


import {
  expandOccurrences,
  copyCalendarDate,
  isCoverage,
  occurrenceMatchesFilter,
  occurrenceOccursOnDay,
  type CalendarEvent,
  type MemberId,
} from "@/lib/family-data";

const MONDAY_FIRST = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SUNDAY_FIRST = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function MonthView({
  month,
  events,
  selectedMembers,
  onSelectDay,
  onPaste,
  onCreateAt,
  weekStartsOn = 1,
  bare = false,
  fill = false,
  compact = false,
  selectedDay,
}: {
  month: Date;
  events: CalendarEvent[];
  selectedMembers: MemberId[];
  onSelectDay: (day: Date) => void;
  /** provided only when an event is copied and the user may create events */
  onPaste?: ((day: Date) => void) | undefined;
  /** press-and-hold on an empty day; provided only when the user may create events */
  onCreateAt?: ((day: Date, withTime: boolean) => void) | undefined;
  /** 0 = Sunday-first grid, 1 = Monday-first grid */
  weekStartsOn?: 0 | 1;
  /** render without the card frame (parent supplies a stationary one) */
  bare?: boolean;
  /** stretch the grid to the parent's height so the whole month fits without scrolling */
  fill?: boolean;
  /** Phone Month overview; full event content is rendered in its agenda. */
  compact?: boolean;
  selectedDay?: Date;
}) {
  const { dragProps, dropProps, draggingKey, dialog } = useReschedule();
  const { categoryAppearanceFor, family, workTimeZone } = useCalendar();
  /** the household's Babysitter calendar — the only source that tints a day cell */
  const babysitterSourceId = family?.babysitter_calendar_source_id ?? null;

  const WEEKDAYS = weekStartsOn === 0 ? SUNDAY_FIRST : MONDAY_FIRST;
  const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn });
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn });
  const occurrences = expandOccurrences(events, gridStart, gridEnd);
  const days: Date[] = [];
  for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) days.push(d);
  const weeks = Math.max(1, Math.round(days.length / 7));

  // In fill mode rows share the available height, so how many event rows fit is
  // measured rather than hardcoded: 6-week months get shorter rows automatically.
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [rowHeight, setRowHeight] = useState(0);
  useEffect(() => {
    const node = gridRef.current;
    if (!fill || !node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setRowHeight(node.clientHeight / weeks));
    observer.observe(node);
    setRowHeight(node.clientHeight / weeks);
    return () => observer.disconnect();
  }, [fill, weeks]);

  const EVENT_ROW_PX = 15;
  const maxVisible = fill
    ? Math.max(1, Math.min(5, Math.floor((rowHeight - 30) / EVENT_ROW_PX) || 1))
    : 3;


  // Press-and-hold an empty day to create an event. The day is captured on
  // pointer down so a single hook can serve every cell.
  const pressedDay = useRef<Date | null>(null);
  const longPressProps = useLongPress(
    onCreateAt ? () => {
      const day = pressedDay.current;
      if (day) onCreateAt(day, false);
    } : undefined,
    {
      shouldIgnore: (target) =>
        target instanceof Element && Boolean(target.closest("[data-occurrence],button")),
    },
  );




  /** Month cells only change the day; the event keeps its time of day. */
  const sameTimeOn = (day: Date, occurrence: { start: Date }) => {
    const next = copyCalendarDate(day);
    next.setHours(occurrence.start.getHours(), occurrence.start.getMinutes(), 0, 0);
    return next;
  };


  return (
    <>
      {dialog}
    <div
      className={cn(
        "calendar-gesture-surface overflow-hidden",
        fill && "flex min-h-0 flex-1 flex-col",
        !bare && "rounded-3xl border border-border-soft bg-surface shadow-soft",
      )}
    >
      <div className="grid shrink-0 grid-cols-7 border-b border-border-soft bg-surface-muted">
        {WEEKDAYS.map((day) => (
          <div
            key={day}
            className={cn(
              "text-center text-[11px] font-bold tracking-wide text-muted-foreground uppercase",
              compact ? "py-0.5" : fill ? "py-1 sm:py-2" : "py-2",
            )}
          >
            <span className="hidden sm:inline">{day}</span>
            <span className="sm:hidden">{day[0]}</span>
          </div>
        ))}
      </div>
      <div
        ref={gridRef}
        className={cn("grid grid-cols-7", fill && "min-h-0 flex-1")}
        style={fill ? { gridTemplateRows: `repeat(${weeks}, minmax(0, 1fr))` } : undefined}
      >
        {days.map((day, dayIndex) => {
          // Mark the first cell of the week row that contains the 1st of this
          // month; the vertical Month scroller uses it as the header anchor.
          const rowStart = dayIndex % 7 === 0;
          const rowContainsFirst =
            rowStart &&
            days
              .slice(dayIndex, dayIndex + 7)
              .some((d) => d.getDate() === 1 && isSameMonth(d, month));
          const dayOccurrences = occurrences.filter((o) => compact || o.event.work_timezone
            ? occurrenceOccursOnDay(o, day)
            : isSameDay(o.start, day));
          const coverage = dayOccurrences.filter((o) => isCoverage(o.event));
          // Day markers wear each background calendar's chosen symbol (babysitter,
          // work, …) so a day with both shows both; repeated symbols show once.
          const coverageIcons = (() => {
            const seen = new Set<string>();
            const icons: { Icon: typeof Baby; label: string }[] = [];
            for (const o of coverage) {
              const appearance = categoryAppearanceFor(o.event);
              const key = `${appearance.icon ?? ""}|${appearance.label}`;
              if (seen.has(key)) continue;
              seen.add(key);
              icons.push({
                Icon: calendarIconComponent(appearance.icon) ?? Baby,
                label: appearance.label,
              });
            }
            return icons;
          })();

          const visible = dayOccurrences.filter(
            (o) => !isCoverage(o.event) && occurrenceMatchesFilter(o, selectedMembers),
          );
          const inMonth = isSameMonth(day, month);
          const today = isSameDay(day, workTimeZone ? copyCalendarDate(day, Date.now()) : new Date());
          const selected = compact && selectedDay && isSameDay(day, selectedDay);
          const indicators = dayOccurrences.filter(
            (o) => isCoverage(o.event) || occurrenceMatchesFilter(o, selectedMembers),
          );
          const overflowing = visible.length > maxVisible;
          const shownCount = overflowing ? Math.max(1, maxVisible - 1) : maxVisible;

          return (
            <div
              key={day.toISOString()}
              role="button"
              tabIndex={0}
              aria-label={format(day, "EEEE, MMMM d")}
              aria-pressed={compact ? Boolean(selected) : undefined}
              {...(rowContainsFirst
                ? { "data-month-start": format(month, "yyyy-MM") }
                : {})}
              onClick={() => onSelectDay(day)}
              {...dropProps((_e, o) => sameTimeOn(day, o))}
              {...longPressProps}
              onPointerDown={(e) => {
                pressedDay.current = day;
                longPressProps.onPointerDown?.(e);
              }}

              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onSelectDay(day);
                }
              }}
              className={cn(
                "relative cursor-pointer border-t border-l border-border-soft text-left align-top first:border-l-0 hover:bg-secondary/60",
                compact
                  ? "h-9 min-w-0 overflow-hidden px-0.5 py-0"
                  : fill
                  ? "min-h-0 overflow-hidden p-1 sm:p-2"
                  : "min-h-[92px] p-1.5 sm:min-h-[124px] sm:p-2",
                !inMonth && "opacity-45",
                selected && "bg-secondary ring-1 ring-inset ring-primary",
                // Only a Babysitter-calendar event tints the day; a Work-only
                // day keeps the normal background but still shows its marker.
                dayOccurrences.some(
                  (o) => !!babysitterSourceId && o.event.calendar_source_id === babysitterSourceId,
                ) && "bg-coverage/70",
              )}
            >
              <div
                className={cn(
                  "flex items-center justify-between gap-1",
                  compact ? "mb-0" : fill ? "mb-0.5" : "mb-1",
                )}
              >
                <span
                  className={cn(
                    "flex items-center justify-center rounded-full font-bold",
                    compact ? "h-5 w-5 text-xs" : fill ? "h-5 w-5 text-[11px] sm:h-6 sm:w-6 sm:text-xs" : "h-6 w-6 text-xs",
                    today ? "bg-primary text-primary-foreground" : "text-foreground",
                  )}
                >
                  {format(day, "d")}
                </span>
                {!compact && onPaste ? (
                  <button
                    type="button"
                    aria-label={`Paste copied event on ${format(day, "MMMM d")}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onPaste(day);
                    }}
                    className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-primary/15 text-primary"
                  >
                    <ClipboardPaste className="h-3.5 w-3.5" />
                  </button>
                ) : !compact && coverageIcons.length > 0 ? (
                  <span className="flex shrink-0 items-center gap-0.5">
                    {coverageIcons.map(({ Icon, label }) => (
                      <Icon
                        key={label}
                        className="h-3.5 w-3.5 text-coverage-foreground"
                        aria-label={label}
                      />
                    ))}
                  </span>
                ) : null}

              </div>
              {compact ? (
                <div className="flex h-3 min-w-0 items-center gap-0.5" aria-hidden>
                  {indicators.slice(0, 3).map((o) => (
                    <span key={o.key} className={cn("h-1.5 w-1.5 shrink-0 rounded-full", eventAccentClass(categoryAppearanceFor(o.event)), o.event.babysitter_needed && "ring-1 ring-warning")} />
                  ))}
                  {indicators.length > 3 ? (
                    <span className="min-w-0 truncate text-[9px] leading-none font-medium text-muted-foreground">+{indicators.length - 3}</span>
                  ) : null}
                </div>
              ) : <div className={fill ? "space-y-px" : "space-y-1"}>
                {visible.slice(0, shownCount).map((occurrence) => (
                  <div
                    key={occurrence.key}
                    data-occurrence=""
                    {...dragProps(occurrence)}
                    className={cn(draggingKey === occurrence.key && "opacity-40")}
                  >
                    <EventPill occurrence={occurrence} compact={fill} />
                  </div>
                ))}
                {overflowing ? (
                  <p className="px-1 text-[10px] font-semibold text-muted-foreground">
                    +{visible.length - shownCount} more
                  </p>
                ) : null}
              </div>}
            </div>
          );
        })}
      </div>

    </div>
    </>
  );
}
