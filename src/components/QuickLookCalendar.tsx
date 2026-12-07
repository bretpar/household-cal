import { useEffect, useMemo, useRef, useState, type ReactNode, type UIEvent } from "react";
import { addDays, format, isSameDay, startOfDay } from "date-fns";
import { CalendarRange, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useCalendar } from "@/lib/calendar-store";
import { usePhoneCalendarLayout } from "@/hooks/use-mobile";
import { QUICK_LOOK_DAYS, quickLookDays, quickLookTime } from "@/lib/quick-look";
import { type Occurrence } from "@/lib/family-data";
import { eventAccentClass, eventTintClass } from "@/lib/event-colors";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./ui/dialog";

export type QuickLookRange = { from: Date; to: Date };

const DAYS_BEFORE_TODAY = 14;
const DAYS_AFTER_TODAY = 30;

/** Existing adapters own all data, filters and permission-appropriate event actions. */
export function QuickLookCalendar({ today, filter, onRangeChange, connectedUnavailable = false }: {
  today: Date;
  filter: ReactNode;
  onRangeChange?: (range: QuickLookRange | null) => void;
  connectedUnavailable?: boolean;
}) {
  const { visibleEvents, selectedMembers, setVisibleRange, openOccurrence, loading, loadingRange, loadError } = useCalendar();
  const { isLandscape, isPhoneScreen } = usePhoneCalendarLayout();
  const [open, setOpen] = useState(false);
  const [offset, setOffset] = useState(0);
  const [gridHeight, setGridHeight] = useState<number>();
  const openingDetails = useRef(false);
  const scroller = useRef<HTMLDivElement>(null);
  const dayColumns = useRef<(HTMLDivElement | null)[]>([]);
  const todayStamp = startOfDay(today).getTime();
  const columns = isPhoneScreen && !isLandscape ? QUICK_LOOK_DAYS.portrait : QUICK_LOOK_DAYS.wide;
  const anchor = useMemo(() => addDays(startOfDay(today), -DAYS_BEFORE_TODAY), [todayStamp]);
  const start = addDays(startOfDay(today), offset);
  const days = useMemo(
    () => quickLookDays(visibleEvents, selectedMembers, anchor, DAYS_BEFORE_TODAY + DAYS_AFTER_TODAY + 1),
    [visibleEvents, selectedMembers, anchor],
  );

  useEffect(() => {
    if (onRangeChange) onRangeChange(open ? { from: start, to: addDays(start, columns) } : null);
    else if (open) setVisibleRange(start, addDays(start, columns));
    else setVisibleRange(addDays(today, -2), addDays(today, 3));
  }, [open, todayStamp, offset, columns, onRangeChange, setVisibleRange]);

  const scrollToOffset = (next: number, behavior: ScrollBehavior = "smooth") => {
    const bounded = Math.max(-DAYS_BEFORE_TODAY, Math.min(DAYS_AFTER_TODAY - columns + 1, next));
    setOffset(bounded);
    const node = scroller.current;
    if (!node) return;
    node.scrollTo({ left: (bounded + DAYS_BEFORE_TODAY) * (node.clientWidth / columns), behavior });
  };

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => scrollToOffset(offset, "auto"));
    return () => cancelAnimationFrame(frame);
  }, [open, columns, todayStamp]);

  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const first = offset + DAYS_BEFORE_TODAY;
      const heights = dayColumns.current.slice(first, first + columns).map(day => day?.scrollHeight ?? 0);
      const height = Math.max(0, ...heights);
      setGridHeight(current => Math.abs((current ?? 0) - height) > 1 ? height : current);
    });
    return () => cancelAnimationFrame(frame);
  }, [open, offset, columns, days]);

  const changeOpen = (next: boolean) => {
    if (next) setOffset(0);
    setOpen(next);
  };
  const openEvent = (occurrence: Occurrence) => {
    openingDetails.current = true;
    setOpen(false);
    openOccurrence(occurrence);
  };
  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const node = event.currentTarget;
    const width = node.clientWidth / columns;
    if (!width) return;
    const next = Math.round(node.scrollLeft / width) - DAYS_BEFORE_TODAY;
    setOffset(current => current === next ? current : next);
  };

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button className="h-11 min-w-0 w-full rounded-full bg-accent px-3 font-bold text-accent-foreground shadow-none hover:bg-accent/80"><CalendarRange aria-hidden />Quick Look</Button></DialogTrigger>
    <DialogContent hideClose className="quick-look-dialog gap-0 p-0" onCloseAutoFocus={event => { if (openingDetails.current) { event.preventDefault(); openingDetails.current = false; } }}>
      <header className="flex shrink-0 items-center justify-between gap-1 border-b border-border-soft px-2 py-2">
        <div className="min-w-0 pl-1">
          <DialogTitle className="text-base">Quick Look</DialogTitle>
          <DialogDescription className="truncate text-[11px]">{format(start, "MMM d")} – {format(addDays(start, columns - 1), "MMM d")}</DialogDescription>
        </div>
        <div className="flex shrink-0 items-center gap-0.5">
          <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label="Previous day" disabled={offset <= -DAYS_BEFORE_TODAY} onClick={() => scrollToOffset(offset - 1)}><ChevronLeft aria-hidden /></Button>
          <Button variant="ghost" className="h-11 rounded-full px-2" onClick={() => scrollToOffset(0)}>Today</Button>
          <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label="Next day" disabled={offset >= DAYS_AFTER_TODAY - columns + 1} onClick={() => scrollToOffset(offset + 1)}><ChevronRight aria-hidden /></Button>
          {filter}
          <DialogClose asChild><Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label="Close Quick Look"><X aria-hidden /></Button></DialogClose>
        </div>
      </header>
      {connectedUnavailable && <p role="status" className="px-3 py-1 text-xs text-destructive">Connected family events are unavailable. Your private shifts remain visible.</p>}
      {loading || loadingRange ? <p role="status" className="px-3 py-1 text-xs text-muted-foreground">Loading calendar…</p> : loadError ? <p role="alert" className="px-3 py-1 text-xs text-destructive">Couldn’t load events. Close and try again.</p> : null}
      <div
        ref={scroller}
        className="quick-look-scroll min-h-0 overflow-auto overscroll-contain snap-x snap-mandatory"
        style={{ height: gridHeight ? `${gridHeight}px` : undefined, touchAction: "pan-x pan-y", WebkitOverflowScrolling: "touch" }}
        onScroll={onScroll}
      >
        <div className="flex w-full items-start">
          {days.map(({ date, occurrences }, index) => <div
            key={date.toISOString()}
            ref={node => { dayColumns.current[index] = node; }}
            aria-label={format(date, "EEEE, MMMM d")}
            role="group"
            className="min-w-0 shrink-0 snap-start border-r border-border-soft last:border-r-0"
            style={{ width: `${100 / columns}%` }}
          >
            <h3 aria-label={format(date, "EEEE, MMMM d")} className="flex flex-col items-center border-b border-border-soft py-1 text-xs font-semibold">
              <span className="text-[10px] text-muted-foreground">{format(date, "EEE")}</span>
              <span className={cn("flex size-6 items-center justify-center rounded-full", isSameDay(date, today) && "bg-primary text-primary-foreground")}>{format(date, "d")}</span>
            </h3>
            <div className="space-y-0.5 px-0.5 py-1 sm:px-1">
              {occurrences.map(o => <QuickLookCard key={o.key} occurrence={o} onOpen={openEvent} />)}
            </div>
          </div>)}
        </div>
      </div>
    </DialogContent>
  </Dialog>;
}

function QuickLookCard({ occurrence, onOpen }: { occurrence: Occurrence; onOpen: (o: Occurrence) => void }) {
  const { categoryAppearanceFor } = useCalendar();
  const appearance = categoryAppearanceFor(occurrence.event);
  const time = quickLookTime(occurrence.start, occurrence.end, occurrence.event.all_day);
  const label = quickLookTitle(occurrence.event.title);
  return <button type="button" onClick={() => onOpen(occurrence)} aria-label={`${occurrence.event.title}, ${time}`} className={cn("relative block min-h-9 w-full rounded px-1 py-0.5 text-left text-foreground focus-visible:outline-2 focus-visible:outline-ring", eventTintClass(appearance))}>
    <span aria-hidden className={cn("absolute inset-y-0 left-0 w-0.5 rounded-l", eventAccentClass(appearance))} />
    <span className="line-clamp-2 block break-normal text-[11px] leading-tight font-semibold [overflow-wrap:normal] [hyphens:none]">{label}</span>
    <span className="block whitespace-nowrap text-[9.5px] leading-tight tracking-tighter text-muted-foreground">{time}</span>
  </button>;
}
/** Concise display text for the fast-scan view; the full title stays in the accessible name and details. */
function quickLookTitle(title: string): string {
  const short = title
    .replace(/\s*[(\-–,]?\s*\d{1,2}(:\d{2})?\s*(am|pm)?\s*(to|-|–)\s*\d{1,2}(:\d{2})?\s*(am|pm)\)?\s*$/i, "")
    .replace(/^babysitter\b/i, "Sitter")
    .trim();
  return short ? short[0]!.toUpperCase() + short.slice(1) : title;
}
