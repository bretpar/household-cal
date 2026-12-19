import { useState } from "react";
import { timesheetHourTotals, type TimesheetEntry, type TimesheetView } from "@/lib/timesheets.functions";
import { localHours } from "@/lib/timesheet-periods";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

/** Unsaved Sick Time / PTO inputs — kept apart from worked hours. */
export type LeaveDraft = { sick: string; pto: string; noWork: boolean };
type LeaveEntry = Pick<TimesheetEntry, "sick_hours" | "pto_hours" | "actual_start" | "actual_end">;

const fmt = (h: number) => `${Math.round(h * 100) / 100} h`;
const parse = (v: string) => (v.trim() === "" ? 0 : Number(v));

/** "Sick 3 h · PTO 2 h", or null when the shift carries no leave. */
export function entryLeaveLabel(e: Pick<TimesheetEntry, "sick_hours" | "pto_hours">): string | null {
  const sick = Number(e.sick_hours ?? 0), pto = Number(e.pto_hours ?? 0);
  const parts = [sick > 0 ? `Sick ${fmt(sick)}` : "", pto > 0 ? `PTO ${fmt(pto)}` : ""].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

/** True when a saved full-day leave was un-ticked but its (equal) times were left unchanged. Overnight times stay valid. */
export const leaveTimesMissing = (wasNoWork: boolean, noWork: boolean, start: string, end: string) => wasNoWork && !noWork && start === end;

/**
 * Editor state for optional leave hours. A type is offered when the Owner turned it on for
 * the caregiver; hours already recorded stay visible (and may only shrink) after it is turned off.
 */
export function useLeaveState(entry: LeaveEntry | null | undefined, enabled: TimesheetView["leave"], draft?: LeaveDraft) {
  const oldSick = Number(entry?.sick_hours ?? 0), oldPto = Number(entry?.pto_hours ?? 0);
  const initSick = oldSick > 0 ? String(oldSick) : "", initPto = oldPto > 0 ? String(oldPto) : "";
  const initNoWork = !!entry && oldSick + oldPto > 0 && Date.parse(entry.actual_start) === Date.parse(entry.actual_end);
  const [sick, setSick] = useState(draft?.sick ?? initSick);
  const [pto, setPto] = useState(draft?.pto ?? initPto);
  const [noWork, setNoWork] = useState(draft?.noWork ?? initNoWork);
  const showSick = enabled?.sick === true || oldSick > 0, showPto = enabled?.pto === true || oldPto > 0;
  const sickNum = showSick ? parse(sick) : oldSick, ptoNum = showPto ? parse(pto) : oldPto;
  const ok = (n: number, on: boolean, old: number) => Number.isFinite(n) && n >= 0 && n <= 24 && (on || n <= old + 0.005);
  const sickValid = ok(sickNum, enabled?.sick === true, oldSick), ptoValid = ok(ptoNum, enabled?.pto === true, oldPto);
  const total = (Number.isFinite(sickNum) ? sickNum : 0) + (Number.isFinite(ptoNum) ? ptoNum : 0);
  const offNoWork = noWork && (showSick || showPto);
  return {
    sick, setSick, pto, setPto, noWork: offNoWork, setNoWork, showSick, showPto, sickValid, ptoValid, total,
    visible: showSick || showPto,
    dirty: parse(sick) !== parse(initSick) || parse(pto) !== parse(initPto) || offNoWork !== initNoWork,
    valid: sickValid && ptoValid && (!offNoWork || total > 0),
    /** A saved full-day leave loads with equal start and end; un-ticking it needs real worked times, not a 24-hour shift. */
    timesMissing: (start: string, end: string) => leaveTimesMissing(initNoWork, offNoWork, start, end),
    /** Worked hours for the local time inputs; zero for a shift that was not worked. */
    worked: (start: string, end: string) => (offNoWork ? 0 : start && end ? localHours(start, end) : 0),
    payload: () => ({
      sick_hours: Math.round(sickNum * 100) / 100, pto_hours: Math.round(ptoNum * 100) / 100,
      ...(offNoWork ? { no_work: true } : {}),
    }),
    draft: (): LeaveDraft => ({ sick, pto, noWork }),
    reset: () => { setSick(initSick); setPto(initPto); setNoWork(initNoWork); },
  };
}
export type LeaveState = ReturnType<typeof useLeaveState>;

export function TimesheetLeaveFields({ id, state, workedHours, timesMissing }: { id: string; state: LeaveState; workedHours: number; timesMissing?: boolean }) {
  if (!state.visible) return null;
  const field = (key: "sick" | "pto", label: string, value: string, set: (v: string) => void, valid: boolean) => (
    <div className="min-w-0 space-y-1">
      <Label htmlFor={`${key}-${id}`} className="block whitespace-nowrap text-xs leading-4">{label}</Label>
      <Input id={`${key}-${id}`} type="number" inputMode="decimal" min={0} max={24} step="0.25" placeholder="0"
        value={value} aria-invalid={!valid} onChange={(e) => set(e.target.value)} />
    </div>
  );
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {state.showSick ? field("sick", "Sick Time hours", state.sick, state.setSick, state.sickValid) : null}
        {state.showPto ? field("pto", "PTO hours", state.pto, state.setPto, state.ptoValid) : null}
      </div>
      {!state.sickValid || !state.ptoValid ? <p className="text-xs text-destructive">Enter 0 to 24 hours. A leave type that is turned off can only be reduced.</p> : null}
      <label htmlFor={`nowork-${id}`} className="-my-2 flex min-h-11 cursor-pointer items-center gap-2 py-2 text-xs">
        <Checkbox id={`nowork-${id}`} checked={state.noWork} onCheckedChange={(v) => state.setNoWork(v === true)} />
        Did not work this shift (full-day leave)
      </label>
      {state.noWork && state.total <= 0 ? <p className="text-xs text-destructive">Add Sick Time or PTO hours for a shift that wasn't worked.</p> : null}
      {timesMissing ? <p className="text-xs text-destructive">Enter the start and end times that were worked.</p> : null}
      {state.total > 0 ? <p className="text-xs font-semibold">Total payable · {fmt(workedHours + state.total)}</p> : null}
    </div>
  );
}

/** Period lines shown only when leave exists: Sick Time, PTO and total payable hours. */
export function LeaveSummary({ entries, total, className }: { entries: Parameters<typeof timesheetHourTotals>[0]; total: number; className?: string }) {
  const t = timesheetHourTotals(entries);
  if (!t.hasLeave) return null;
  return (
    <div className={className ?? "text-xs text-muted-foreground"}>
      <p>Worked · {fmt(total)}</p>
      {t.sick > 0 ? <p>Sick Time · {fmt(t.sick)}</p> : null}
      {t.pto > 0 ? <p>PTO · {fmt(t.pto)}</p> : null}
      <p className="font-semibold">Total payable hours · {fmt(total + t.sick + t.pto)}</p>
    </div>
  );
}
