import { useEffect, useState } from "react";
import { ChevronDown } from "lucide-react";
import { TimeField } from "@/components/TimeField";
import { TimesheetLeaveFields, type LeaveState } from "@/components/TimesheetLeaveFields";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addDaysKey } from "@/lib/timesheet-periods";

export function additionalHoursPopulated(sick: string, pto: string, noWork: boolean, note: string) {
  return Number(sick) > 0 || Number(pto) > 0 || noWork || note.trim().length > 0;
}

export function editHourTotals(worked: number, sick: string, pto: string) {
  const hours = (v: string) => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0;
  return { worked, sick: hours(sick), pto: hours(pto), payable: worked + hours(sick) + hours(pto) };
}

/** Shared hour fields only; each editor retains its own authorization and save path. */
export function TimesheetHoursFields({ id, date, setDate, minDate, maxDate, dateEditable = false, start, setStart, end, setEnd, note, setNote, leave }: {
  id: string; date: string; setDate?: (date: string) => void; minDate: string; maxDate: string; dateEditable?: boolean;
  start: string; setStart: (time: string) => void; end: string; setEnd: (time: string) => void;
  note: string; setNote: (note: string) => void; leave: LeaveState;
}) {
  const overnight = !leave.noWork && !!start && !!end && end <= start;
  const populated = additionalHoursPopulated(leave.sick, leave.pto, leave.noWork, note);
  const [datesOpen, setDatesOpen] = useState(dateEditable || overnight);
  const [optionsOpen, setOptionsOpen] = useState(populated);
  useEffect(() => { if (populated) setOptionsOpen(true); }, [populated]);
  useEffect(() => { if (overnight) setDatesOpen(true); }, [overnight]);
  const totals = editHourTotals(leave.worked(start, end), leave.sick, leave.pto);
  const fmt = (n: number) => `${Math.round(n * 100) / 100} h`;
  return <div className="min-w-0 space-y-2">
    <div className="grid min-w-0 grid-cols-2 gap-2">
      <div className="min-w-0 space-y-1"><Label htmlFor={`hours-start-${id}`} className="text-xs">Start time</Label><TimeField id={`hours-start-${id}`} value={start} onChange={setStart} /></div>
      <div className="min-w-0 space-y-1"><Label htmlFor={`hours-end-${id}`} className="text-xs">End time</Label><TimeField id={`hours-end-${id}`} value={end} onChange={setEnd} /></div>
    </div>
    <Collapsible open={datesOpen} onOpenChange={setDatesOpen}>
      <CollapsibleTrigger className="flex min-h-9 w-full items-center justify-between gap-2 text-xs text-muted-foreground">
        <span>Dates · {date}{overnight ? ` → ${addDaysKey(date, 1)}` : ""}</span><ChevronDown className={`size-4 shrink-0 ${datesOpen ? "rotate-180" : ""}`} />
      </CollapsibleTrigger>
      <CollapsibleContent className="grid min-w-0 grid-cols-2 gap-2 pb-2">
        <div className="min-w-0 space-y-1"><Label htmlFor={`hours-date-${id}`} className="text-xs">Start date</Label><Input id={`hours-date-${id}`} type="date" className="block w-full min-w-0 max-w-full appearance-none" readOnly={!dateEditable} min={minDate} max={maxDate} value={date} onChange={e => setDate?.(e.target.value)} /></div>
        <div className="min-w-0 space-y-1"><Label htmlFor={`hours-end-date-${id}`} className="text-xs">End date</Label><Input id={`hours-end-date-${id}`} type="date" className="block w-full min-w-0 max-w-full appearance-none" readOnly value={overnight ? addDaysKey(date, 1) : date} /></div>
      </CollapsibleContent>
    </Collapsible>
    <Collapsible open={optionsOpen} onOpenChange={setOptionsOpen} className="border-t border-border">
      <CollapsibleTrigger className="flex min-h-10 w-full items-center justify-between text-sm font-medium">Additional options<ChevronDown className={`size-4 ${optionsOpen ? "rotate-180" : ""}`} /></CollapsibleTrigger>
      <CollapsibleContent className="space-y-2 pb-2">
        <TimesheetLeaveFields id={id} state={leave} timesMissing={leave.timesMissing(start, end)} />
        <div className="space-y-1"><Label htmlFor={`hours-note-${id}`} className="text-xs">Notes (optional)</Label><Input id={`hours-note-${id}`} value={note} maxLength={500} onChange={e => setNote(e.target.value)} /></div>
      </CollapsibleContent>
    </Collapsible>
    <div role="status" className="flex flex-wrap gap-x-3 gap-y-1 rounded-lg bg-muted/50 px-3 py-2 text-xs">
      <span>Worked · {fmt(totals.worked)}</span>
      {leave.showSick ? <span>Sick Time · {fmt(totals.sick)}</span> : null}
      {leave.showPto ? <span>PTO · {fmt(totals.pto)}</span> : null}
      <span className="font-semibold">Total payable · {fmt(totals.payable)}</span>
    </div>
    <p className="text-xs text-muted-foreground">{leave.noWork ? "The times above are ignored for a shift that wasn't worked." : "An end time before the start counts as overnight."}</p>
  </div>;
}