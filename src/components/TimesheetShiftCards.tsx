import { useState, type ReactNode } from "react";
import { format, startOfWeek } from "date-fns";
import { formatInTimeZone } from "date-fns-tz";
import { ChevronRight, Flag, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";

const hrs = (h: number) => `${Number(h.toFixed(2))} hrs`;
const dayDate = (key: string) => new Date(`${key}T12:00:00`);

/** "8 AM–5 PM", "9–11 AM", "7:30 AM–5:30 PM"; compact gives "7:30a–5:30p". */
export function formatShiftRange(startIso: string | null | undefined, endIso: string | null | undefined, tz: string, compact = false) {
  if (!startIso || !endIso) return "—";
  const part = (iso: string) => {
    const [time = "", period = ""] = formatInTimeZone(iso, tz, "h:mm a").split(" ");
    return { time: time.replace(/:00$/, ""), period };
  };
  const a = part(startIso), b = part(endIso);
  if (compact) return `${a.time}${a.period[0]?.toLowerCase() ?? ""}–${b.time}${b.period[0]?.toLowerCase() ?? ""}`;
  return a.period === b.period ? `${a.time}–${b.time} ${b.period}` : `${a.time} ${a.period}–${b.time} ${b.period}`;
}

export function groupByWeek<T>(items: T[], dateOf: (item: T) => string) {
  const weeks: { key: string; items: T[] }[] = [];
  for (const item of items) {
    const key = format(startOfWeek(dayDate(dateOf(item)), { weekStartsOn: 1 }), "yyyy-MM-dd");
    const last = weeks[weeks.length - 1];
    if (last?.key === key) last.items.push(item); else weeks.push({ key, items: [item] });
  }
  return weeks;
}

export function ShiftWeeks<T>({ items, dateOf, render, empty }: { items: T[]; dateOf: (item: T) => string; render: (item: T) => ReactNode; empty?: string }) {
  if (!items.length) return <p className="rounded-2xl border border-border-soft bg-card p-4 text-sm text-muted-foreground">{empty ?? "No shifts this period."}</p>;
  return <>{groupByWeek(items, dateOf).map(w => <section key={w.key} className="space-y-2">
    <h3 className="px-1 text-[13px] font-semibold uppercase tracking-wide text-muted-foreground">Week of {format(dayDate(w.key), "MMM d")}</h3>
    <ul className="divide-y divide-border-soft overflow-hidden rounded-2xl border border-border-soft bg-card">{w.items.map(render)}</ul>
  </section>)}</>;
}

/** One-line range: full format, compact on very narrow screens; never wraps. */
function Range({ start, end, tz }: { start: string | null | undefined; end: string | null | undefined; tz: string }) {
  return <span className="block min-w-0 whitespace-nowrap text-[15px] font-semibold tabular-nums">
    <span className="hidden min-[360px]:inline">{formatShiftRange(start, end, tz)}</span>
    <span className="min-[360px]:hidden">{formatShiftRange(start, end, tz, true)}</span>
  </span>;
}

export function ShiftCard({ workDate, start, end, hours, adjusted, tz, onOpen, disabled, leave }: {
  leave?: string | null; workDate: string; start: string | null | undefined; end: string | null | undefined; hours: number; adjusted: boolean; tz: string; onOpen: () => void; disabled?: boolean;
}) {
  return <li>
    <button type="button" disabled={disabled} onClick={onOpen}
      className="grid min-h-14 w-full grid-cols-[2.5rem_minmax(0,1fr)_auto_auto] items-center gap-2 px-3 py-2 text-left hover:bg-surface-muted active:bg-surface-muted disabled:opacity-70 sm:gap-3 sm:px-4">
      <span className="text-center"><span className="block text-[11px] font-semibold uppercase text-muted-foreground">{format(dayDate(workDate), "EEE")}</span><span className="block text-lg font-bold leading-tight tabular-nums">{format(dayDate(workDate), "d")}</span></span>
      <Range start={start} end={end} tz={tz} />
      <span className="text-right">
        <span className="flex items-center justify-end gap-1.5 whitespace-nowrap text-[15px] font-semibold tabular-nums">
          {adjusted ? <Flag className="size-3.5 shrink-0 text-amber-500" aria-label="Hours adjusted" /> : null}{hrs(hours)}
        </span>
        {leave ? <span className="block whitespace-nowrap text-[11px] font-medium text-muted-foreground">{leave}</span> : null}
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  </li>;
}

/** Shared read-only header for a single shift's details. */
export function ShiftDetailsSummary({ workDate, tz, scheduled, actual, adjusted, note, extra, leave }: {
  leave?: string | null; workDate: string; tz: string;
  scheduled: { start: string | null | undefined; end: string | null | undefined; hours: number } | null;
  actual: { start: string | null | undefined; end: string | null | undefined; hours: number; label: string } | null;
  adjusted: boolean; note?: string | null | undefined; extra?: ReactNode;
}) {
  return <div className="space-y-2 rounded-2xl border border-border-soft bg-card p-3 text-sm">
    <p className="font-bold">{format(dayDate(workDate), "EEEE, MMM d")}</p>
    {scheduled ? <div className="flex justify-between gap-2"><span className="text-muted-foreground">Scheduled</span><span className="whitespace-nowrap tabular-nums">{formatShiftRange(scheduled.start, scheduled.end, tz)} · {hrs(scheduled.hours)}</span></div> : null}
    {actual ? <div className="flex justify-between gap-2"><span className="text-muted-foreground">{actual.label}</span><span className="whitespace-nowrap font-semibold tabular-nums">{formatShiftRange(actual.start, actual.end, tz)} · {hrs(actual.hours)}</span></div> : null}
    {adjusted ? <p className="flex items-center gap-1 text-xs font-semibold text-amber-600"><Flag className="size-3" aria-hidden />Hours adjusted from schedule</p> : null}
    {leave ? <div className="flex justify-between gap-2"><span className="text-muted-foreground">Leave</span><span className="whitespace-nowrap font-semibold tabular-nums">{leave}</span></div> : null}
    {extra}
    {note ? <p className="text-xs text-muted-foreground">Note: {note}</p> : null}
  </div>;
}

export type RemoveMode = "timesheet" | "calendar";

/** Calendar+timesheet removal is one server transaction; never fall back to a second write after it fails. */
export async function runShiftRemoval(mode: RemoveMode, removeEverywhere: () => Promise<void>, removeFromTimesheet: () => Promise<void>) {
  if (mode === "calendar") return removeEverywhere();
  return removeFromTimesheet();
}

/** Delete action plus confirmation; calendar removal only when offered. Cancel changes nothing. */
export function RemoveShiftAction({ canRemoveFromCalendar, onRemove }: { canRemoveFromCalendar: boolean; onRemove: (mode: RemoveMode) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<RemoveMode>("timesheet");
  const [busy, setBusy] = useState(false);
  return <>
    <Button type="button" variant="ghost" className="w-full text-destructive" onClick={() => { setMode("timesheet"); setOpen(true); }}><Trash2 className="size-4" />Delete shift</Button>
    <Dialog open={open} onOpenChange={o => { if (!busy) setOpen(o); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Delete this shift?</DialogTitle><DialogDescription>Choose where to remove it from.</DialogDescription></DialogHeader>
        <RadioGroup value={mode} onValueChange={v => setMode(v as RemoveMode)} className="space-y-2">
          <Label className="flex items-start gap-2 rounded-xl border border-border-soft p-3 font-normal"><RadioGroupItem value="timesheet" className="mt-0.5" /><span><span className="block font-semibold">Remove from timesheet only</span><span className="block text-xs text-muted-foreground">The calendar event stays.</span></span></Label>
          {canRemoveFromCalendar ? <Label className="flex items-start gap-2 rounded-xl border border-border-soft p-3 font-normal"><RadioGroupItem value="calendar" className="mt-0.5" /><span><span className="block font-semibold">Remove from timesheet and calendar</span><span className="block text-xs text-muted-foreground">Only this day is deleted from the calendar.</span></span></Label> : null}
        </RadioGroup>
        <DialogFooter className="grid grid-cols-2 gap-2 sm:flex">
          <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
          <Button variant="destructive" disabled={busy} onClick={async () => { setBusy(true); try { await onRemove(mode); setOpen(false); } finally { setBusy(false); } }}>{busy ? "Removing…" : "Delete"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
