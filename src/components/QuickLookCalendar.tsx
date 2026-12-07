import { useEffect, useMemo, useRef, useState, type ReactNode, type TouchEvent } from "react";
import { addDays, format, isSameDay, startOfDay } from "date-fns";
import { CalendarRange, ChevronLeft, ChevronRight } from "lucide-react";
import { useCalendar } from "@/lib/calendar-store";
import { usePhoneCalendarLayout } from "@/hooks/use-mobile";
import { QUICK_LOOK_DAYS, quickLookDays, quickLookTime } from "@/lib/quick-look";
import { type Occurrence } from "@/lib/family-data";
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
  const { isLandscape, isPhoneScreen } = usePhoneCalendarLayout();
  const [open, setOpen] = useState(false);
  const [offset, setOffset] = useState(0);
  const openingDetails = useRef(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const todayStamp = startOfDay(today).getTime();
  const columns = isPhoneScreen && !isLandscape ? QUICK_LOOK_DAYS.portrait : QUICK_LOOK_DAYS.wide;
  const start = useMemo(() => addDays(startOfDay(today), offset), [todayStamp, offset]);
  const days = useMemo(() => quickLookDays(visibleEvents, selectedMembers, start, columns), [visibleEvents, selectedMembers, start, columns]);
  useEffect(() => {
    if (onRangeChange) onRangeChange(open ? { from: start, to: addDays(start, columns) } : null);
    else if (open) setVisibleRange(start, addDays(start, columns));
    else setVisibleRange(addDays(today, -2), addDays(today, 3));
  }, [open, start, columns, onRangeChange, setVisibleRange, todayStamp]);
  const changeOpen = (next: boolean) => { if (next) setOffset(0); setOpen(next); };
  const openEvent = (occurrence: Occurrence) => { openingDetails.current = true; setOpen(false); openOccurrence(occurrence); };
  const onTouchEnd = (event: TouchEvent) => {
    const from = touch.current; touch.current = null;
    const t = event.changedTouches[0];
    if (!from || !t) return;
    const dx = t.clientX - from.x;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(t.clientY - from.y) * 1.5) setOffset(o => o + (dx < 0 ? 1 : -1));
  };

  return <Dialog open={open} onOpenChange={changeOpen}>
    <DialogTrigger asChild><Button className="h-11 min-w-0 w-full rounded-full bg-accent px-3 font-bold text-accent-foreground shadow-none hover:bg-accent/80"><CalendarRange aria-hidden />Quick Look</Button></DialogTrigger>
    <DialogContent hideClose className="quick-look-dialog gap-0 p-0" onCloseAutoFocus={event => { if (openingDetails.current) { event.preventDefault(); openingDetails.current = false; } }}>
      <header className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 border-b border-border-soft px-3 py-2">
        <div className="min-w-0"><DialogTitle>Quick Look</DialogTitle><DialogDescription className="mt-0.5 truncate text-xs">{format(start, "MMM d")} – {format(addDays(start, columns - 1), "MMM d, yyyy")}</DialogDescription></div>
        <div className="flex shrink-0 items-center gap-1">
          <Button variant="ghost" className="h-11 rounded-full px-2" onClick={() => setOffset(0)}>Today</Button>
          {filter}
          <DialogClose asChild><Button variant="outline" className="h-11 rounded-full px-3">Close</Button></DialogClose>
        </div>
      </header>
      {connectedUnavailable && <p role="status" className="px-3 py-1 text-xs text-destructive">Connected family events are unavailable. Your private shifts remain visible.</p>}
      {loading || loadingRange ? <p role="status" className="px-3 py-1 text-xs text-muted-foreground">Loading calendar…</p> : loadError ? <p role="alert" className="px-3 py-1 text-xs text-destructive">Couldn’t load events. Close and try again.</p> : null}
      <div className="grid shrink-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center border-b border-border-soft">
        <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label="Previous day" onClick={() => setOffset(o => o - 1)}><ChevronLeft aria-hidden /></Button>
        <div className="grid" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {days.map(({ date }) => <h3 key={date.toISOString()} aria-label={format(date, "EEEE, MMMM d")} className="flex flex-col items-center py-1 text-xs font-semibold">
            <span className="text-[10px] text-muted-foreground">{format(date, "EEE")}</span>
            <span className={cn("flex size-6 items-center justify-center rounded-full", isSameDay(date, today) && "bg-primary text-primary-foreground")}>{format(date, "d")}</span>
          </h3>)}
        </div>
        <Button variant="ghost" size="icon" className="size-11 rounded-full" aria-label="Next day" onClick={() => setOffset(o => o + 1)}><ChevronRight aria-hidden /></Button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain" style={{ touchAction: "pan-y" }}
        onTouchStart={event => { const t = event.touches[0]; touch.current = t ? { x: t.clientX, y: t.clientY } : null; }} onTouchEnd={onTouchEnd}>
        <div className="grid min-h-full" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {days.map(({ date, occurrences }) => <div key={date.toISOString()} aria-label={format(date, "EEEE, MMMM d")} role="group" className="min-w-0 space-y-0.5 border-r border-border-soft px-0.5 py-1 last:border-r-0 sm:px-1">
            {occurrences.map(o => <QuickLookCard key={o.key} occurrence={o} onOpen={openEvent} />)}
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
