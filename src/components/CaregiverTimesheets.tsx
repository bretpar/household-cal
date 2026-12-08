import { useEffect, useMemo, useRef, useState } from "react";
import { timesheetPeriodOffset } from "@/lib/caregiver-timesheet-links";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { format } from "date-fns";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ActualDateTimeFields, compactPeriod, SummaryStat, summaryAction, TimesheetSummaryCard } from "@/components/BabysitterTimesheetPresentation";
import { TimesheetReviewModal } from "@/components/TimesheetReviewModal";
import { BabysitterTimesheetPdfActions } from "@/components/BabysitterTimesheetPdfActions";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { getCaregiverTimesheet, removeCaregiverShiftEverywhere, removeCaregiverShiftFromTimesheet, saveCaregiverActual } from "@/lib/independent-caregiver.functions";
import { RemoveShiftAction, runShiftRemoval, ShiftCard, ShiftDetailsSummary, ShiftWeeks } from "@/components/TimesheetShiftCards";
import { buildTimesheetRows, formatHoursValue, sortTimesheetRows, timesheetTotals, timesheetRowStatus, type TimesheetRow } from "@/lib/caregiver-timesheet";
import { type TimesheetDoc } from "@/lib/caregiver-timesheet-pdf";
import { workDate, workInput, workInputInstant } from "@/lib/caregiver-timezone";
import type { CaregiverClient, WorkShift } from "@/lib/independent-caregiver";
import { addDaysKey, payPeriodFor, DEFAULT_PAY_SETTINGS, type PaySettings } from "@/lib/timesheet-periods";

export function CaregiverTimesheets({ userId, clients, timezone, settings: schedule, log, period: linkedPeriod, familyPicker = true, onSetupSchedule, onAddShift, familyOptions, selectedFamily, onFamilySelect }: { userId: string; clients: CaregiverClient[]; timezone: string; settings: PaySettings | null; log?: { shiftId: string; workDate: string }; period?: string; familyPicker?: boolean; onSetupSchedule?: () => void; onAddShift?: () => void; familyOptions?: { id: string; name: string }[]; selectedFamily?: string; onFamilySelect?: (id: string) => void }) {
  const load = useServerFn(getCaregiverTimesheet);
  const save = useServerFn(saveCaregiverActual);
  const removeEverywhere = useServerFn(removeCaregiverShiftEverywhere);
  const excludeShift = useServerFn(removeCaregiverShiftFromTimesheet);
  const [clientId, setClientId] = useState(() => clients.find(c => !c.archived)?.id ?? clients[0]?.id ?? "");
  const [now, setNow] = useState(() => Date.now());
  const today = format(workDate(now, timezone), "yyyy-MM-dd");
  // Log Hours deep link: honor the explicit period, or resolve the shift's work date.
  const requestedPeriod = linkedPeriod ?? (log && schedule ? payPeriodFor(schedule, log.workDate).start : undefined);
  const requestedOffset = requestedPeriod && schedule ? timesheetPeriodOffset(schedule, today, requestedPeriod) : 0;
  const [periodOffset, setPeriodOffset] = useState(requestedOffset ?? 0);
  const [invalidLinkedPeriod] = useState(Boolean(requestedPeriod && schedule && requestedOffset === null));
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  // Unconfigured contacts never load or total a period; the fallback only keeps hooks stable.
  const settings = schedule ?? DEFAULT_PAY_SETTINGS;
  const period = payPeriodFor(settings, today, periodOffset);
  const weekStart = new Date(workInputInstant(`${period.start}T00:00`, timezone));
  const [editing, setEditing] = useState<{ row: TimesheetRow; start: string; end: string; note: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(Boolean(log && schedule));
  useEffect(() => { if (!clients.some(c => c.id === clientId)) setClientId(clients.find(c => !c.archived)?.id ?? ""); }, [clients, clientId]);
  const weekEnd = new Date(workInputInstant(`${addDaysKey(period.end, 1)}T00:00`, timezone));
  const sheet = useQuery({ queryKey: ["caregiver-timesheet", userId, clientId, weekStart.toISOString(), weekEnd.toISOString()], enabled: Boolean(clientId && schedule && !invalidLinkedPeriod),
    queryFn: () => load({ data: { client_id: clientId, from: weekStart.toISOString(), to: weekEnd.toISOString() } }) });
  const fromIso = weekStart.toISOString();
  const toIso = weekEnd.toISOString();
  const rows = useMemo(() => sheet.data ? sortTimesheetRows(buildTimesheetRows(sheet.data.shifts as WorkShift[], sheet.data.actuals, new Date(fromIso), new Date(toIso), timezone)) : [], [sheet.data, fromIso, toIso, timezone]);
  const logOpened = useRef(false);
  useEffect(() => {
    if (logOpened.current || !log || !schedule || invalidLinkedPeriod) return;
    const row = rows.find(r => r.shift.id === log.shiftId && !r.removed);
    if (!row) return;
    logOpened.current = true;
    setEditing({ row, start: workInput(row.actualStart, timezone), end: workInput(row.actualEnd, timezone), note: row.note ?? "" });
  }, [rows, log, schedule, timezone, invalidLinkedPeriod]);
  const totals = timesheetTotals(rows);
  // Identity is stable across local UI updates, but never across users, families or periods.
  const doc: TimesheetDoc | null = useMemo(() => sheet.data ? { caregiverName: sheet.data.caregiverName, familyName: sheet.data.client.name, from: new Date(fromIso), to: new Date(toIso), timezone, rows } : null, [sheet.data, userId, clientId, fromIso, toIso, timezone, rows]);
  const rowStatus = (r: TimesheetRow) => timesheetRowStatus(r, now);
  const statusKey = rows.map(rowStatus).join(",");
  const persist = async (row: TimesheetRow, actual_start: string, actual_end: string, confirmed: boolean, note: string | null) => {
    if (busy) return false;
    setBusy(true);
    try { await save({ data: { shift_id: row.shift.id, actual_start, actual_end, confirmed, note } }); await sheet.refetch(); toast.success(confirmed ? "Hours saved" : "Reset to scheduled hours", { duration: 2000 }); return true; }
    catch (e) { toast.error(e instanceof Error ? e.message : "Could not save hours"); return false; }
    finally { setBusy(false); }
  };
  if (!clients.length) return <p className="text-muted-foreground">Add a family contact in Settings to start a timesheet.</p>;
  if (invalidLinkedPeriod) return <p role="alert" className="text-sm text-destructive">The linked pay period is not available for this family.</p>;
  if (!schedule) return <section className="min-w-0 space-y-3 pb-4 md:pb-0">
    <TimesheetSummaryCard familyName={clients.find(c => c.id === clientId)?.name ?? "Family"} families={familyOptions ?? (familyPicker ? clients : [])} familyId={familyOptions ? selectedFamily ?? clientId : clientId} onFamilyChange={familyOptions && onFamilySelect ? onFamilySelect : setClientId}
      period="No pay period yet" previous={() => {}} next={() => {}} loading={false}>
      <BabysitterTimesheetPdfActions doc={null} statusKey="" scopeKey={`${userId}:${clientId}:unconfigured`} disabled email="" />
    </TimesheetSummaryCard>
    <div role="status" className="space-y-2 rounded-2xl border border-border-soft bg-card p-4">
      <p className="font-semibold">Set up this family's timesheet schedule</p>
      <p className="text-sm text-muted-foreground">Choose how often this family's pay periods repeat. You can keep scheduling shifts in the meantime; timesheet exports turn on once a schedule is set.</p>
      {onSetupSchedule && <Button size="sm" onClick={onSetupSchedule}>Set up schedule</Button>}
    </div>
  </section>;
  return <section className="min-w-0 space-y-3 pb-4 md:pb-0">
    <TimesheetSummaryCard familyName={clients.find(c => c.id === clientId)?.name ?? "Family"} families={familyOptions ?? (familyPicker ? clients : [])} familyId={familyOptions ? selectedFamily ?? clientId : clientId} onFamilyChange={familyOptions && onFamilySelect ? onFamilySelect : setClientId}
      period={compactPeriod(period.start, period.end)} previous={() => setPeriodOffset(periodOffset - 1)} next={() => setPeriodOffset(periodOffset + 1)}
      loading={!sheet.data && !sheet.isError}>
      <dl className="grid grid-cols-2 gap-2 sm:gap-3">
        <SummaryStat label="Scheduled hours" value={`${formatHoursValue(totals.scheduled)} hrs`} />
        <SummaryStat label="Timesheet hours" value={`${formatHoursValue(totals.effective)} hrs`} />
      </dl>
      <Button className={summaryAction} disabled={!sheet.data} onClick={() => setReviewing(true)}>Review Timesheet</Button>
    </TimesheetSummaryCard>
    {sheet.isError && <div role="alert" className="space-y-2 rounded-2xl border border-border-soft bg-card p-4"><p className="text-destructive">Could not load this timesheet.</p><Button variant="outline" onClick={() => void sheet.refetch()}>Try again</Button></div>}
    {sheet.data && <TimesheetReviewModal open={reviewing} onOpenChange={o => { if (!o) setReviewing(false); }} title={sheet.data.client.name} period={compactPeriod(period.start, period.end)}
      status={period.end >= today ? "In progress" : "Ready to send"}
      note={<>Scheduled {formatHoursValue(totals.scheduled)} hrs · Timesheet {formatHoursValue(totals.effective)} hrs{period.end >= today ? " · Still in progress" : ""}</>}
      footer={<BabysitterTimesheetPdfActions plain doc={doc} statusKey={statusKey} scopeKey={`${userId}:${clientId}:${fromIso}:${toIso}`} disabled={sheet.isFetching || !sheet.data} email={sheet.data.client.email ?? ""} emailAction />}>
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-1"><p className="min-w-0 text-xs text-muted-foreground">Tap a shift to adjust its hours.</p>{onAddShift && <Button size="sm" variant="outline" onClick={onAddShift}><Plus className="size-4" />Add shift</Button>}</div>
      <ShiftWeeks items={rows} dateOf={r => r.workDate} empty="No shifts for this family this period." render={r => <ShiftCard key={r.shift.id} workDate={r.workDate} tz={timezone}
        start={r.actualStart} end={r.actualEnd} hours={r.actualHours} adjusted={rowStatus(r) === "adjusted"} disabled={busy || sheet.isFetching}
        onOpen={() => setEditing({ row: r, start: workInput(r.actualStart, timezone), end: workInput(r.actualEnd, timezone), note: r.note ?? "" })} />} />
    </TimesheetReviewModal>}
    <Dialog open={Boolean(editing)} onOpenChange={o => { if (!o && !busy) setEditing(null); }}><DialogContent mobileViewportSafe className="overflow-y-auto sm:max-w-md" onOpenAutoFocus={e => e.preventDefault()}><DialogHeader><DialogTitle>Edit hours</DialogTitle><DialogDescription>Times are in {timezone}.</DialogDescription></DialogHeader>
      {editing && <form className="space-y-4" onSubmit={async e => { e.preventDefault();
        try {
          const prior = editing.row.confirmed ? editing.row : null;
          const start = workInputInstant(editing.start, timezone, prior?.actualStart ?? editing.row.scheduledStart);
          const end = workInputInstant(editing.end, timezone, prior?.actualEnd ?? editing.row.scheduledEnd);
          if (await persist(editing.row, start, end, true, editing.note.trim() || null)) setEditing(null);
        } catch (err) { toast.error(err instanceof Error ? err.message : "Check the times"); } }}>
        <ShiftDetailsSummary workDate={editing.row.workDate} tz={timezone} adjusted={rowStatus(editing.row) === "adjusted"} note={editing.row.note}
          scheduled={editing.row.removed ? null : { start: editing.row.scheduledStart, end: editing.row.scheduledEnd, hours: editing.row.scheduledHours }}
          actual={editing.row.confirmed ? { start: editing.row.actualStart, end: editing.row.actualEnd, hours: editing.row.actualHours, label: rowStatus(editing.row) === "adjusted" ? "Adjusted" : "Entered" } : null}
          extra={editing.row.removed ? <p className="text-xs text-muted-foreground">Removed from calendar</p> : undefined} />
        <ActualDateTimeFields id="actual-start" label="Actual start" value={editing.start} onChange={start => setEditing({ ...editing, start })} />
        <ActualDateTimeFields id="actual-end" label="Actual end" value={editing.end} onChange={end => setEditing({ ...editing, end })} />
        <p className="text-sm font-semibold">Actual hours · {actualPreview(editing.start, editing.end, timezone, editing.row)}</p>
        <div className="space-y-1"><Label htmlFor="actual-note">Note (optional)</Label><Input id="actual-note" maxLength={2000} value={editing.note} onChange={e => setEditing({ ...editing, note: e.target.value })} /></div>
        <Button type="submit" className="w-full" disabled={busy}>{busy ? "Saving…" : "Save hours"}</Button>
        {editing.row.confirmed && <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={async () => { if (await persist(editing.row, editing.row.actualStart, editing.row.actualEnd, false, null)) setEditing(null); }}>Reset to scheduled hours</Button>}
        <RemoveShiftAction canRemoveFromCalendar={!editing.row.removed} onRemove={async mode => {
          try {
            await runShiftRemoval(mode, async () => {
              await removeEverywhere({ data: { id: editing.row.shift.id, version: editing.row.shift.version } });
            }, async () => {
              await excludeShift({ data: { shift_id: editing.row.shift.id } });
            });
            setEditing(null); await sheet.refetch(); toast.success("Shift removed", { duration: 2000 });
          } catch (err) { toast.error(err instanceof Error ? err.message : "Could not remove shift"); throw err; }
        }} />
      </form>}
    </DialogContent></Dialog>
  </section>;
}

function actualPreview(start: string, end: string, timezone: string, row: TimesheetRow) {
  try {
    const a = workInputInstant(start, timezone, row.actualStart);
    const b = workInputInstant(end, timezone, row.actualEnd);
    const elapsed = Date.parse(b) - Date.parse(a);
    return elapsed >= 0 ? `${formatHoursValue(elapsed / 3600000)} hrs` : "Check end date and time";
  } catch { return "—"; }
}
