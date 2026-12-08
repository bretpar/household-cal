import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from "react";
import { addDays, format, isSameDay, startOfDay } from "date-fns";
import { Baby, Briefcase, CalendarRange, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { useCalendar } from "@/lib/calendar-store";
import { usePhoneCalendarLayout } from "@/hooks/use-mobile";
import { QUICK_LOOK_DAYS, quickLookDays, quickLookRange, quickLookTime } from "@/lib/quick-look";
import { isChildcare, isCoverage, type CalendarEvent, type Occurrence } from "@/lib/family-data";
import { eventAccentClass, eventTintClass } from "@/lib/event-colors";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./ui/dialog";

export type QuickLookRange = { from: Date; to: Date };

const DAYS_BEFORE_TODAY = 14;
const DAYS_AFTER_TODAY = 30;

const compactCoverage = (event: CalendarEvent, babysitterSourceId?: string | null) =>
  isCoverage(event) || event.event_type === "work" || isChildcare(event) ||
  (!!babysitterSourceId && event.calendar_source_id === babysitterSourceId);

/** Existing adapters own all data, filters and permission-appropriate event actions. */
export function QuickLookCalendar({ today, filter, onRangeChange, connectedUnavailable = false, caregiverShiftIds }: {
  /** Explicit private shift identities; connected shifts use the server-owned is_my_shift marker. */
  caregiverShiftIds?: ReadonlySet<string>;
  today: Date;
  filter: ReactNode;
  onRangeChange?: (range: QuickLookRange | null) => void;
  connectedUnavailable?: boolean;
}) {
  const { visibleEvents, selectedMembers, setVisibleRange, openOccurrence, loading, loadError, family } = useCalendar();
  const { isLandscape, isPhoneScreen } = usePhoneCalendarLayout();
  const [open, setOpen] = useState(false);
  const [offset, setOffset] = useState(0);
  const offsetRef = useRef(offset);
  offsetRef.current = offset;
  const [previousDays, setPreviousDays] = useState(7);
  const openingDetails = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const eventScroller = useRef<HTMLDivElement>(null);
  const eventColumns = useRef(new Map<string, HTMLDivElement>());
  const [moreBelow, setMoreBelow] = useState<Set<string>>(new Set());
  const todayStamp = startOfDay(today).getTime();
  const columns = isPhoneScreen && !isLandscape ? QUICK_LOOK_DAYS.portrait : QUICK_LOOK_DAYS.wide;
  const anchor = useMemo(() => addDays(startOfDay(today), -DAYS_BEFORE_TODAY), [todayStamp]);
  const start = addDays(startOfDay(today), offset);
  const warmRange = useMemo(() => quickLookRange(today, previousDays), [todayStamp, previousDays]);
  const days = useMemo(
    () => quickLookDays(caregiverShiftIds ? visibleEvents.filter(e => caregiverShiftIds.has(e.id) || e.is_my_shift === true) : visibleEvents, selectedMembers, anchor, DAYS_BEFORE_TODAY + DAYS_AFTER_TODAY + 1),
    [visibleEvents, selectedMembers, anchor, caregiverShiftIds],
  );

  useEffect(() => {
    // Adapter callbacks must not depend on the adapter's recreated no-op setVisibleRange;
    // otherwise each new range object triggers another parent render and range callback.
    onRangeChange?.(warmRange);
  }, [warmRange, onRangeChange]);

  useEffect(() => {
    if (!onRangeChange && open) setVisibleRange(warmRange.from, warmRange.to);
    // Keep the warm range on close; opening and swiping never restore a narrow query.
  }, [open, warmRange, onRangeChange, setVisibleRange]);

  useEffect(() => {
    if (open && offset <= -4) setPreviousDays(DAYS_BEFORE_TODAY);
  }, [open, offset]);

  const scrollToOffset = (next: number, behavior: ScrollBehavior = "smooth") => {
    const bounded = Math.max(-DAYS_BEFORE_TODAY, Math.min(DAYS_AFTER_TODAY - columns + 1, next));
    setOffset(bounded);
    const node = scroller.current;
    if (!node) return;
    node.scrollTo({ left: (bounded + DAYS_BEFORE_TODAY) * (node.clientWidth / columns), behavior });
  };

  // Position the mounted strip before paint, including rotation; never briefly paint
  // the earliest cached day and then jump to Today on the following animation frame.
  const attachScroller = useCallback((node: HTMLDivElement | null) => {
    scroller.current = node;
    if (node) node.scrollLeft = (offsetRef.current + DAYS_BEFORE_TODAY) * (node.clientWidth / columns);
  }, [columns, todayStamp]);

  useEffect(() => {
    const node = eventScroller.current;
    if (!open || !node) return;
    const update = () => {
      const bottom = node.getBoundingClientRect().bottom;
      const next = new Set<string>();
      for (const [key, column] of eventColumns.current) {
        const lastEvent = column.lastElementChild;
        if (lastEvent && lastEvent.getBoundingClientRect().bottom > bottom + 2) next.add(key);
      }
      setMoreBelow(current => current.size === next.size && [...current].every(key => next.has(key)) ? current : next);
    };
    update();
    node.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(node);
    for (const column of eventColumns.current.values()) observer.observe(column);
    return () => { node.removeEventListener("scroll", update); observer.disconnect(); };
  }, [open, days, columns]);

  const changeOpen = (next: boolean) => {
    if (next) setOffset(0);
    setOpen(next);
  };
  const openEvent = useCallback((occurrence: Occurrence) => {
    // Details open above Quick Look; it stays mounted so range, filters and scroll survive.
    openOccurrence(occurrence);
  }, [openOccurrence]);
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const node = event.currentTarget;
    const width = node.clientWidth / columns;
    if (!width) return;
    const next = Math.round(node.scrollLeft / width) - DAYS_BEFORE_TODAY;
    setOffset(current => current === next ? current : next);
  };

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button className="h-11 min-w-0 w-full rounded-full bg-accent px-3 font-bold text-accent-foreground shadow-none hover:bg-accent/80"><CalendarRange aria-hidden />Quick Look</Button></DialogTrigger>
    <DialogContent hideClose className="quick-look-dialog gap-0 p-0" onInteractOutside={event => { if (document.querySelectorAll('[role="dialog"][data-state="open"]').length > 1) event.preventDefault(); }} onCloseAutoFocus={event => { if (openingDetails.current) { event.preventDefault(); openingDetails.current = false; } }}>
      <header className="flex shrink-0 items-center justify-between gap-1 border-b border-border px-2 py-1">
        <div className="min-w-0 pl-1">
          <DialogTitle className="text-base">Quick Look</DialogTitle>
          <DialogDescription className="truncate text-[11px]">
            {connectedUnavailable ? <span role="status" className="text-destructive">Connected family events are unavailable. Your private shifts remain visible.</span> : loadError ? <span role="alert" className="text-destructive">Couldn’t load events. Close and try again.</span> : loading ? <span role="status">Loading calendar…</span> : <>{format(start, "MMM d")} – {format(addDays(start, columns - 1), "MMM d")}</>}
          </DialogDescription>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label="Previous day" disabled={offset <= -DAYS_BEFORE_TODAY} onClick={() => scrollToOffset(offset - 1)}><ChevronLeft aria-hidden /></Button>
          <Button variant="ghost" className="h-11 rounded-full px-2" onClick={() => scrollToOffset(0)}>Today</Button>
          <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label="Next day" disabled={offset >= DAYS_AFTER_TODAY - columns + 1} onClick={() => scrollToOffset(offset + 1)}><ChevronRight aria-hidden /></Button>
          {filter}
        </div>
      </header>
      <div
        ref={attachScroller}
        className="quick-look-scroll min-h-0 overflow-x-auto overflow-y-hidden overscroll-contain snap-x snap-mandatory border border-border"
        style={{ touchAction: "pan-x pan-y", WebkitOverflowScrolling: "touch" }}
        onScroll={onScroll}
      >
        <div className="flex h-full flex-col" style={{ width: `${days.length * 100 / columns}%` }}>
          <div className="flex shrink-0">
            {days.map(({ date }) => <h3 key={date.toISOString()} aria-label={format(date, "EEEE, MMMM d")} className="flex shrink-0 snap-start flex-col items-center border-r border-b border-border last:border-r-0 py-1 text-xs font-semibold" style={{ width: `${100 / days.length}%` }}>
              <span className="text-[10px] text-muted-foreground">{format(date, "EEE")}</span>
              <span className={cn("flex size-6 items-center justify-center rounded-full", isSameDay(date, today) && "bg-primary text-primary-foreground")}>{format(date, "d")}</span>
            </h3>)}
          </div>
          <div className="quick-look-events relative min-h-0">
            <div aria-hidden className="pointer-events-none absolute inset-0 flex">
              {days.map(({ date }) => <div key={date.toISOString()} className="h-full shrink-0 border-r border-border last:border-r-0" style={{ width: `${100 / days.length}%` }} />)}
            </div>
            <div ref={eventScroller} className="h-full overflow-x-hidden overflow-y-auto overscroll-y-contain">
              <div className="flex min-h-full items-start">
                {days.map(({ date, occurrences }) => {
                  const key = date.toISOString();
                  const compact = (o: Occurrence) => compactCoverage(o.event, family?.babysitter_calendar_source_id);
                  const ordered = caregiverShiftIds ? occurrences : [...occurrences.filter(compact), ...occurrences.filter(o => !compact(o))];
                  return <div key={key} role="group" aria-label={format(date, "EEEE, MMMM d")} className="min-w-0 shrink-0" style={{ width: `${100 / days.length}%` }}>
                    <div ref={node => { if (node) eventColumns.current.set(key, node); else eventColumns.current.delete(key); }} className="space-y-0.5 px-0.5 pt-1 pb-5 sm:px-1">
                      {ordered.map(o => <QuickLookCard key={o.key} occurrence={o} onOpen={openEvent} caregiver={!!caregiverShiftIds} />)}
                    </div>
                  </div>;
                })}
              </div>
            </div>
            <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 flex">
              {days.map(({ date }) => <div key={date.toISOString()} className="flex h-5 shrink-0 items-end justify-center" style={{ width: `${100 / days.length}%` }}>
                {moreBelow.has(date.toISOString()) && <div className="quick-look-more flex h-5 w-full items-end justify-center"><ChevronDown className="size-3 text-muted-foreground" /></div>}
              </div>)}
            </div>
          </div>
        </div>
      </div>
      <footer className="shrink-0 border-t border-border-soft p-2">
        <DialogClose asChild><Button className="h-11 w-full rounded-full font-bold">Close</Button></DialogClose>
      </footer>
    </DialogContent>
  </Dialog>;
}

const QuickLookCard = memo(function QuickLookCard({ occurrence, onOpen, caregiver }: { occurrence: Occurrence; onOpen: (o: Occurrence) => void; caregiver: boolean }) {
  const { categoryAppearanceFor, family, sources, memberById } = useCalendar();
  const appearance = categoryAppearanceFor(occurrence.event);
  const time = quickLookTime(occurrence.start, occurrence.end, occurrence.event.all_day);
  const label = caregiver ? appearance.label : quickLookTitle(occurrence.event.title);
  if (!caregiver && compactCoverage(occurrence.event, family?.babysitter_calendar_source_id)) {
    const childcare = isChildcare(occurrence.event) || (!!family?.babysitter_calendar_source_id && occurrence.event.calendar_source_id === family.babysitter_calendar_source_id);
    const Icon = childcare ? Baby : Briefcase;
    const source = sources.find(source => source.id === occurrence.event.calendar_source_id);
    const parents = occurrence.member_ids.map(id => memberById[id]).filter(member => member?.role === "parent");
    const colors = childcare ? [source?.color ?? occurrence.event.source_color] : parents.length ? parents.map(member => member?.color) : [source?.color ?? occurrence.event.source_color];
    return <button type="button" onClick={() => onOpen(occurrence)} aria-label={`${occurrence.event.title}, ${time}`} className={cn("flex w-full min-w-0 items-center gap-0.5 rounded py-0.5 text-left focus-visible:outline-2 focus-visible:outline-ring", occurrence.event.babysitter_needed && "ring-1 ring-inset ring-warning")}>
      {colors.map((color, index) => <Icon key={index} aria-hidden className="size-3 shrink-0" style={{ color: color ? `var(--member-${color})` : "var(--coverage-foreground)" }} />)}
      <span className="whitespace-nowrap text-[9.5px] leading-tight tracking-tighter">{time}</span>
    </button>;
  }
  return <button type="button" onClick={() => onOpen(occurrence)} aria-label={`${occurrence.event.title}, ${time}`} className={cn("relative block min-h-9 w-full rounded px-1 py-0.5 text-left text-foreground focus-visible:outline-2 focus-visible:outline-ring", occurrence.event.babysitter_needed && "ring-1 ring-inset ring-warning", eventTintClass(appearance))}>
    <span aria-hidden className={cn("absolute inset-y-0 left-0 w-0.5 rounded-l", eventAccentClass(appearance))} />
    <span className="line-clamp-2 block break-normal text-[11px] leading-tight font-semibold [overflow-wrap:normal] [hyphens:none]">{label}</span>
    <span className="block whitespace-nowrap text-[9.5px] leading-tight tracking-tighter text-muted-foreground">{time}</span>
  </button>;
});
/** Concise display text for the fast-scan view; the full title stays in the accessible name and details. */
function quickLookTitle(title: string): string {
  const short = title
    .replace(/\s*[(\-–,]?\s*\d{1,2}(:\d{2})?\s*(am|pm)?\s*(to|-|–)\s*\d{1,2}(:\d{2})?\s*(am|pm)\)?\s*$/i, "")
    .replace(/^babysitter\b/i, "Sitter")
    .trim();
  return short ? short[0]!.toUpperCase() + short.slice(1) : title;
}
