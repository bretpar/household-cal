import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { addDays, format, isSameDay, startOfDay, startOfWeek } from "date-fns";
import { CalendarRange } from "lucide-react";
import { useCalendar } from "@/lib/calendar-store";
import { useWeekStart } from "@/lib/week-start-preference";
import { usePhoneCalendarLayout } from "@/hooks/use-mobile";
import { QUICK_LOOK_DAYS, QUICK_LOOK_WEEK_BATCH, quickLookDays } from "@/lib/quick-look";
import { formatCompactTimeRange, type Occurrence } from "@/lib/family-data";
import { eventAccentClass, eventTintClass } from "@/lib/event-colors";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "./ui/dialog";

export type QuickLookRange = { from: Date; to: Date };

/** Existing adapters own all data, filters and permission-appropriate event actions. */
export function QuickLookCalendar({ today, filter, onRangeChange, connectedUnavailable = false }: {
  today: Date;
  filter: ReactNode;
  onRangeChange?: (range: QuickLookRange | null) => void;
  connectedUnavailable?: boolean;
}) {
  const { visibleEvents, selectedMembers, setVisibleRange, openOccurrence, loading, loadingRange, loadError } = useCalendar();
  const { weekStart } = useWeekStart();
  const { isLandscape } = usePhoneCalendarLayout();
  const [open, setOpen] = useState(false);
  const [weeks, setWeeks] = useState(QUICK_LOOK_WEEK_BATCH);
  const [weekOffset, setWeekOffset] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const scroll = useRef<HTMLDivElement>(null);
  const openingDetails = useRef(false);
  const todayStamp = startOfDay(today).getTime();
  const start = useMemo(() => addDays(startOfWeek(startOfDay(today), { weekStartsOn: weekStart }), weekOffset * 7), [todayStamp, weekStart, weekOffset]);
  const count = weeks * 7;
  const columns = isLandscape ? QUICK_LOOK_DAYS.landscape : QUICK_LOOK_DAYS.portrait;
  const days = useMemo(() => quickLookDays(visibleEvents, selectedMembers, start, count), [visibleEvents, selectedMembers, start, count]);
  useEffect(() => {
    if (onRangeChange) onRangeChange(open ? { from: start, to: addDays(start, count) } : null);
    else if (open) setVisibleRange(start, addDays(start, count));
    else setVisibleRange(addDays(today, -2), addDays(today, 3));
  }, [open, start, count, onRangeChange, setVisibleRange, todayStamp]);
  const changeOpen = (next: boolean) => {
    if (next) { setWeeks(QUICK_LOOK_WEEK_BATCH); setWeekOffset(0); setExpanded(new Set()); }
    setOpen(next);
  };
  const openEvent = (occurrence: Occurrence) => { openingDetails.current = true; setOpen(false); openOccurrence(occurrence); };
  const goToday = () => {
    setWeekOffset(0); setWeeks(QUICK_LOOK_WEEK_BATCH); setExpanded(new Set());
    scroll.current?.scrollTo({ top: 0, behavior: "instant" });
  };
  const upcoming = () => {
    // Keep requests below the existing private/connected date-window limits.
    // At twelve weeks, slide the oldest batch out while adding the next batch.
    if (weeks >= 12) { setWeekOffset(previous => previous + QUICK_LOOK_WEEK_BATCH); setExpanded(new Set()); }
    else setWeeks(previous => previous + QUICK_LOOK_WEEK_BATCH);
  };

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button className="h-11 min-w-0 w-full rounded-full bg-accent px-3 font-bold text-accent-foreground shadow-none hover:bg-accent/80"><CalendarRange aria-hidden />Quick Look</Button></DialogTrigger>
    <DialogContent hideClose className="quick-look-dialog gap-0 p-0" onCloseAutoFocus={event => { if (openingDetails.current) { event.preventDefault(); openingDetails.current = false; } }}>
      <header className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border-soft px-3 py-2">
        <div className="min-w-0"><DialogTitle>Quick Look</DialogTitle><DialogDescription className="mt-1 text-xs">{format(start, "MMM d")} – {format(addDays(start, count - 1), "MMM d, yyyy")}</DialogDescription></div>
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" className="h-11 rounded-full px-2" onClick={goToday}>Today</Button>
          {filter}
          <DialogClose asChild><Button variant="outline" className="h-11 rounded-full px-3">Close</Button></DialogClose>
        </div>
      </header>
      <div ref={scroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {connectedUnavailable && <p role="status" className="px-3 py-2 text-xs text-destructive">Connected family events are unavailable. Your private shifts remain visible.</p>}
        {loading || loadingRange ? <p role="status" className="px-3 py-2 text-sm text-muted-foreground">Loading calendar…</p> : loadError ? <p role="alert" className="px-3 py-2 text-sm text-destructive">Couldn’t load events. Close and try again.</p> : null}
        {Array.from({ length: Math.ceil(days.length / columns) }, (_, row) => {
          const rowDays = days.slice(row * columns, (row + 1) * columns);
          const first = rowDays[0];
          if (!first) return null;
          return <section key={first.date.toISOString()} aria-label={`Days from ${format(first.date, "MMMM d")}`} className="border-b border-border-soft">
            <p className="bg-surface-muted px-2 py-1 text-xs font-bold text-muted-foreground">{format(first.date, "MMMM yyyy")}</p>
            <div className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
              {rowDays.map(({ date, occurrences }) => {
                const key = date.toISOString();
                const all = expanded.has(key);
                return <div key={key} className="min-w-0 border-r border-border-soft px-0.5 pb-2 last:border-r-0 sm:px-1">
                  <h3 aria-label={format(date, "EEEE, MMMM d")} className="flex min-h-11 flex-col items-center justify-center py-1 text-xs font-semibold">
                    <span className="text-[10px] text-muted-foreground">{format(date, "EEEEE")}</span>
                    <span className={cn("flex size-6 items-center justify-center rounded-full", isSameDay(date, today) && "bg-primary text-primary-foreground")}>{format(date, "d")}</span>
                  </h3>
                  <div className="space-y-0.5">
                    {(all ? occurrences : occurrences.slice(0, 3)).map(o => <QuickLookCard key={o.key} occurrence={o} onOpen={openEvent} />)}
                    {occurrences.length > 3 && <button type="button" aria-label={`${all ? "Collapse" : "Show all"} ${occurrences.length} events on ${format(date, "MMMM d")}`} aria-expanded={all} className="min-h-11 w-full break-words rounded-md text-[11px] font-bold text-primary" onClick={() => setExpanded(previous => { const next = new Set(previous); if (next.has(key)) next.delete(key); else next.add(key); return next; })}>{all ? "Less" : `+${occurrences.length - 3} more`}</button>}
                  </div>
                </div>;
              })}
            </div>
          </section>;
        })}
        <div className="p-3 text-center"><Button variant="outline" className="min-h-11 rounded-full" disabled={loading || loadingRange} onClick={upcoming}>Show upcoming weeks</Button></div>
      </div>
    </DialogContent>
  </Dialog>;
}

function QuickLookCard({ occurrence, onOpen }: { occurrence: Occurrence; onOpen: (o: Occurrence) => void }) {
  const { categoryAppearanceFor } = useCalendar();
  const appearance = categoryAppearanceFor(occurrence.event);
  const time = formatCompactTimeRange(occurrence.start, occurrence.end, occurrence.event.all_day);
  const label = quickLookTitle(occurrence.event.title);
  return <button type="button" onClick={() => onOpen(occurrence)} aria-label={`${occurrence.event.title}, ${time}`} className={cn("relative block min-h-9 w-full rounded px-1 py-0.5 text-left text-foreground focus-visible:outline-2 focus-visible:outline-ring", eventTintClass(appearance))}>
    <span aria-hidden className={cn("absolute inset-y-0 left-0 w-0.5 rounded-l", eventAccentClass(appearance))} />
    <span className="block truncate text-[11px] leading-tight font-semibold">{label}</span>
    <span className="block truncate whitespace-nowrap text-[10px] leading-tight tracking-tight text-muted-foreground">{time}</span>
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
