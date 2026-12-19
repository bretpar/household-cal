import { entryLeaveLabel, LeaveSummary, TimesheetLeaveFields, useLeaveState } from "@/components/TimesheetLeaveFields";
import { PaidSummary, TimesheetPaidFields, usePaidState } from "@/components/TimesheetPaidFields";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { ChevronRight, Plus } from "lucide-react";
import { RemoveShiftAction, ShiftCard, ShiftDetailsSummary } from "@/components/TimesheetShiftCards";
import { type ReactNode, createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import { format, startOfWeek } from "date-fns";
import { getVerifiedMembership, subscribeVerifiedMembership } from "@/lib/auth-guard";
import { compactPeriod, SummaryStat, summaryAction, TimesheetSummaryCard } from "@/components/BabysitterTimesheetPresentation";
import { BabysitterTimesheetPdfActions } from "@/components/BabysitterTimesheetPdfActions";
import { TimesheetReviewModal } from "@/components/TimesheetReviewModal";
import { TimesheetsTutorial } from "@/components/TimesheetsTutorial";
import { householdTimesheetDoc, householdShiftStatus } from "@/lib/household-timesheet-pdf";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { toast } from "sonner";



import { requestCalendarDayView, writeCalendarAnchor } from "@/lib/calendar-anchor-session";
import {
  clearTimesheetDraft,
  draftKey,
  readTimesheetDraft,
  readTimesheetPeriod,
  writeTimesheetDraft,
  writeTimesheetPeriod,
} from "@/lib/timesheet-draft-session";
import { TimeField } from "@/components/TimeField";
import { useCalendar } from "@/lib/calendar-store";


import { timesheetStatusRevalidated } from "@/lib/timesheet-editability";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  formatHoursLabel,
  hoursBetween,
  localHours,
  addDaysKey,
  payPeriodHeading,
  flaggedByScheduleConflict,
  SCHEDULE_CONFLICT_NOTE,
  SCHEDULE_CONFLICT_STATUS,
} from "@/lib/timesheet-periods";
import { MY_TIMESHEET_ACTIONS_KEY } from "@/components/TimesheetSettings";
import {
  removeTimesheetEntry,
  getMyTimesheet,
  saveTimesheetEntry,
  submitTimesheet,
  type TimesheetEntry,
  type TimesheetView,
  countsTowardTotals,
  listMyTimesheets,
  resolveShiftConflict,
  timesheetEntryFullyPaid,
} from "@/lib/timesheets.functions";
import { useAppResume } from "@/lib/use-app-resume";
import { TimesheetConflicts } from "@/components/TimesheetConflicts";


export const fmtDate = (key: string, opts: Intl.DateTimeFormatOptions = { month: "short", day: "numeric" }) =>
  new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
export const fmtTime = (iso: string | null, tz: string) =>
  iso ? new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz }) : "—";

const SelectedFamily = createContext<{ userId: string; familyId: string; name: string } | null>(null);

export function HouseholdCaregiverTimesheet({ userId, familyId, name, period, log, familyOptions, selectedFamily, onFamilySelect }: { userId?: string; familyId?: string; name?: string; period?: string; log?: LogTarget; familyOptions?: { id: string; name: string }[]; selectedFamily?: string; onFamilySelect?: (id: string) => void }) {
  const selected = userId && familyId ? { userId, familyId, name: name ?? "Family" } : null;
  const picker = familyOptions && onFamilySelect ? { families: familyOptions, familyId: selectedFamily ?? "", onFamilyChange: onFamilySelect } : null;
  return <FamilyPicker.Provider value={picker}><SelectedFamily.Provider value={selected}><LogTargetContext.Provider value={log ?? null}><TimesheetPage key={familyId ?? "current"} period={period} logDate={log?.workDate} /></LogTargetContext.Provider></SelectedFamily.Provider></FamilyPicker.Provider>;
}
const FamilyPicker = createContext<{ families: { id: string; name: string }[]; familyId: string; onFamilyChange: (id: string) => void } | null>(null);

/** Log Hours deep link from caregiver Today: opens one exact shift in its pay period. */
type LogTarget = { eventId: string; workDate: string };
const LogTargetContext = createContext<LogTarget | null>(null);

function TimesheetPage({ period, logDate }: { period: string | undefined; logDate?: string | undefined }) {
  const selected = useContext(SelectedFamily);
  const draftScope = selected ? `${selected.userId}:${selected.familyId}` : undefined;
  const [logWorkDate, setLogWorkDate] = useState(period ? undefined : logDate);
  const [linkPeriod, setLinkPeriod] = useState(() => period ?? (logDate ? undefined : readTimesheetPeriod(draftScope)));
  const [offset, setOffset] = useState(0);
  const fetchSheet = useServerFn(getMyTimesheet);
  const { family } = useCalendar();
  const membership = useSyncExternalStore(subscribeVerifiedMembership, getVerifiedMembership, () => null);
  const scopeKey = selected
    ? membership?.userId === selected.userId ? `${selected.userId}:${selected.familyId}:caregiver` : ""
    : membership && family?.id === membership.family_id ? `${membership.userId}:${membership.family_id}:${membership.role}` : "";
  const [previewState, setPreviewState] = useState<{ key: string; values: Record<string, number> }>({ key: "", values: {} });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  const query = useQuery({
    queryKey: ["my-timesheet", scopeKey, linkPeriod ? `p:${linkPeriod}` : logWorkDate ? `d:${logWorkDate}` : offset],
    enabled: Boolean(scopeKey),
    queryFn: async () => {
      const verified = getVerifiedMembership();
      const result = await fetchSheet({ data: { offset, ...(linkPeriod ? { period_start: linkPeriod } : logWorkDate ? { work_date: logWorkDate } : {}), ...(selected ? { family_id: selected.familyId } : {}) } });
      if (!verified || getVerifiedMembership() !== verified) throw new Error("stale session");
      return result;
    },
    refetchInterval: 60_000,
    refetchOnWindowFocus: true,
    staleTime: 0,
    refetchOnMount: "always",
  });
  useAppResume(() => { if (scopeKey) void query.refetch(); }, 0);
  const sheet = scopeKey ? query.data : undefined;
  const previewKey = `${scopeKey}:${sheet?.id ?? "loading"}`;
  const preview = previewState.key === previewKey ? previewState.values : {};
  const setPreview: Dispatch<SetStateAction<Record<string, number>>> = update => setPreviewState(prior => ({
    key: previewKey, values: typeof update === "function" ? update(prior.key === previewKey ? prior.values : {}) : update,
  }));
  // Remember the shown pay period for this session so returning restores it.
  useEffect(() => {
    if (sheet) writeTimesheetPeriod(sheet.period_start, draftScope);
  }, [sheet?.period_start]);
  // Leaving an emailed deep link: continue navigating from the resolved period.
  const move = (delta: number) => {
    const base = (linkPeriod || logWorkDate) && sheet ? sheet.offset : offset;
    setLinkPeriod(undefined);
    setLogWorkDate(undefined);
    setOffset(Math.min(12, base + delta));
  };
  // Offset 0 is the period containing today, as computed by the server from the
  // household schedule and time zone; jump straight back to it.
  const [reviewing, setReviewing] = useState(Boolean(logWorkDate));
  const listFn = useServerFn(listMyTimesheets);
  const past = useQuery({
    queryKey: ["my-timesheet", scopeKey, "list"], enabled: Boolean(scopeKey), refetchInterval: 60_000,
    queryFn: () => listFn({ data: selected ? { family_id: selected.familyId } : {} }),
  });
  const openCard = (periodStart: string) => { setLogWorkDate(undefined); setLinkPeriod(periodStart); setReviewing(true); };
  const goCurrent = () => {
    setLogWorkDate(undefined);
    setLinkPeriod(undefined);
    setOffset(0);
  };

  return (
    <div className="mx-auto min-w-0 max-w-2xl space-y-4 pb-4 md:pb-0">
      {!selected && <h1 className="flex items-center gap-1 text-2xl font-bold sm:text-3xl">Timesheet<TimesheetsTutorial audience="connected" /></h1>}
      <HouseholdSummary sheet={sheet} familyName={scopeKey ? selected?.name ?? family?.name ?? "Family" : "Family"} scopeKey={scopeKey} preview={preview} now={now}
        reviewing={reviewing} setReviewing={setReviewing}
        statusRevalidated={timesheetStatusRevalidated(query)} previous={() => move(-1)} next={() => move(1)} current={goCurrent}
        body={sheet ? (sheet.upcoming ? <UpcomingBody sheet={sheet} now={now} /> : <SheetBody key={`${scopeKey}:${sheet.id}`} sheet={sheet} now={now} preview={preview} setPreview={setPreview} statusRevalidated={timesheetStatusRevalidated(query)} />) : null} />
      <CaregiverCardList title="Open timesheets" items={(past.data ?? []).filter(t => t.id !== sheet?.id && (t.status === "submitted" || t.status === "needs_correction"))} onOpen={openCard} />
      <CaregiverCardList title="Past timesheets" items={(past.data ?? []).filter(t => t.id !== sheet?.id && (t.status === "approved" || t.status === "closed"))} onOpen={openCard} />
      {query.error ? (
        <p className="text-center text-sm text-destructive">
          {query.error instanceof Error ? query.error.message : "Could not load timesheet"}
        </p>
      ) : null}
      {query.error && <Button variant="outline" className="w-full" onClick={() => void query.refetch()}>Try again</Button>}
    </div>
  );
}

function HouseholdSummary({ sheet, familyName, scopeKey, preview, now, statusRevalidated, previous, next, current, body, reviewing, setReviewing }: {
  sheet: (TimesheetView & { offset: number; can_next: boolean }) | undefined; familyName: string; scopeKey: string;
  preview: Record<string, number>; now: number; statusRevalidated: boolean; previous: () => void; next: () => void; current: () => void; body: ReactNode; reviewing: boolean; setReviewing: (open: boolean) => void;
}) {
  const picker = useContext(FamilyPicker);
  const selected = useContext(SelectedFamily);
  const draftScope = selected ? `${selected.userId}:${selected.familyId}` : undefined;
  const qc = useQueryClient();
  const submit = useServerFn(submitTimesheet);
  const doc = useMemo(() => {
    if (!sheet) return null;
    const cachedName = qc.getQueriesData<TimesheetView>({ queryKey: ["my-timesheet", scopeKey] }).find(([, data]) => data?.caregiver_name)?.[1]?.caregiver_name ?? "";
    return householdTimesheetDoc({ ...sheet, entries: sheet.entries.filter(countsTowardTotals) }, familyName, cachedName);
  }, [sheet, familyName, scopeKey, qc]);
  const entries = sheet?.entries.filter(countsTowardTotals) ?? [];
  const total = entries.reduce((n, e) => n + (preview[e.id] ?? hoursBetween(e.actual_start, e.actual_end)), 0) + (preview["new"] ?? 0);
  const scheduled = entries.reduce((n, e) => n + hoursBetween(e.scheduled_start, e.scheduled_end), 0);
  const statuses = sheet ? entries.map(e => householdShiftStatus(e, sheet, now)) : [];
  const editable = Boolean(sheet && !sheet.upcoming && statusRevalidated && (sheet.status === "draft" || sheet.status === "needs_correction") && !sheet.before_start && !sheet.read_only);
  const mutation = useMutation({
    mutationFn: () => { if (!sheet || !editable) throw new Error("This timesheet cannot be submitted"); return submit({ data: { ...(selected ? { family_id: selected.familyId } : {}), timesheet_id: sheet.id } }); },
    onSuccess: () => { toast.success("Timesheet submitted"); void qc.invalidateQueries({ queryKey: ["my-timesheet"] }); void qc.invalidateQueries({ queryKey: MY_TIMESHEET_ACTIONS_KEY }); },
    onError: e => toast.error(e instanceof Error ? e.message : "Could not submit"),
  });
  const label = !sheet ? "Review & submit timesheet" : sheet.status === "submitted" ? "Awaiting Review" : sheet.status === "needs_correction" && !flaggedByScheduleConflict(sheet) ? "Resubmit Timesheet" : sheet.status === "approved" ? "Approved" : sheet.status === "closed" ? "Closed" : "Review & submit timesheet";
  const explain = !sheet ? "" : sheet.upcoming ? "This pay period hasn't started yet."
    : sheet.status === "submitted" ? "Submitted. Awaiting the family's review."
    : flaggedByScheduleConflict(sheet) ? SCHEDULE_CONFLICT_NOTE
    : sheet.status === "needs_correction" ? "The family asked for a correction. Review and resubmit."
    : sheet.status === "draft" && sheet.is_current ? "This pay period is still in progress."
    : sheet.status === "draft" ? "Ready to review and submit." : "";
  return <>
    <TimesheetSummaryCard familyName={familyName} {...(picker ?? {})} period={sheet ? compactPeriod(sheet.period_start, sheet.period_end) : ""} previous={previous} next={next} nextDisabled={!sheet?.can_next} current={!sheet?.is_current ? current : undefined} heading={sheet ? payPeriodHeading(sheet) : undefined} loading={!sheet}>
      <dl className="grid grid-cols-2 gap-2"><SummaryStat label="Scheduled hours" value={formatHoursLabel(scheduled)} /><SummaryStat label="Timesheet hours" value={formatHoursLabel(total)} /></dl>
      <LeaveSummary entries={sheet?.entries ?? []} total={total} className="text-xs text-primary-foreground/80" />
      <PaidSummary entries={sheet?.entries ?? []} total={total} className="text-xs text-primary-foreground/80" />
      <Button className={summaryAction} disabled={!sheet} onClick={() => setReviewing(true)}>Review Timesheet</Button>
    </TimesheetSummaryCard>
    {sheet && <TimesheetReviewModal open={reviewing} onOpenChange={o => { if (!o && !mutation.isPending) setReviewing(false); }} title={familyName} period={compactPeriod(sheet.period_start, sheet.period_end)}
      status={sheet.upcoming ? "Upcoming" : label === "Review & submit timesheet" ? "Draft" : label} note={<>Scheduled {formatHoursLabel(scheduled)} · Timesheet {formatHoursLabel(total)}{explain ? ` · ${explain}` : ""}</>}
      footer={<>
        {!sheet.upcoming && <Button className="min-h-11 w-full rounded-full" disabled={!editable || mutation.isPending} onClick={() => mutation.mutate()}>{mutation.isPending ? "Submitting…" : label}</Button>}
        <BabysitterTimesheetPdfActions plain doc={doc} scopeKey={`${scopeKey}:${sheet.id}`} statusKey={statuses.join(",")} disabled={!statusRevalidated || !doc?.caregiverName} />
      </>}>{body}</TimesheetReviewModal>}
  </>;
}

const CARD_STATUS: Record<string, { label: string; tone: string }> = {
  submitted: { label: "Awaiting family review", tone: "bg-warning-soft text-warning-foreground" },
  needs_correction: { label: "Sent back for correction", tone: "bg-destructive/10 text-destructive" },
  approved: { label: "Approved", tone: "bg-success-soft text-success" },
  closed: { label: "Closed", tone: "bg-surface-muted text-muted-foreground" },
};

function CaregiverCardList({ title, items, onOpen }: { title: string; items: { id: string; period_start: string; period_end: string; status: string; submitted_at?: string | null; hours: number }[]; onOpen: (periodStart: string) => void }) {
  if (!items.length) return null;
  return <section className="space-y-2">
    <h2 className="px-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">{title}</h2>
    <ul className="divide-y divide-border-soft overflow-hidden rounded-2xl border border-border-soft bg-card">
      {items.map(t => { const st = flaggedByScheduleConflict(t) ? { label: SCHEDULE_CONFLICT_STATUS, tone: "bg-destructive/10 text-destructive" } : CARD_STATUS[t.status] ?? { label: t.status, tone: "bg-secondary text-secondary-foreground" };
        return <li key={t.id}><Button type="button" variant="ghost" onClick={() => onOpen(t.period_start)}
          className="grid h-auto min-h-[60px] w-full grid-cols-[minmax(0,1fr)_auto] items-center gap-3 whitespace-normal rounded-none px-4 py-3 text-left hover:bg-surface-muted">
          <span className="min-w-0">
            <span className="block text-[15px] font-semibold tabular-nums">{fmtDate(t.period_start)} – {fmtDate(t.period_end)} · {formatHoursLabel(t.hours)}</span>
            <span className={`mt-1 inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${st.tone}`}>{st.label}</span>
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
        </Button></li>; })}
    </ul>
  </section>;
}

function groupEntries(entries: TimesheetEntry[]) {
  const weeks = new Map<string, TimesheetEntry[]>();
  for (const e of [...entries].sort((a, b) => a.work_date.localeCompare(b.work_date) || Date.parse(a.actual_start) - Date.parse(b.actual_start))) {
    const week = format(startOfWeek(new Date(`${e.work_date}T12:00:00`), { weekStartsOn: 1 }), "yyyy-MM-dd");
    weeks.set(week, [...(weeks.get(week) ?? []), e]);
  }
  return [...weeks];
}

/** Future previews remain read-only and keep the household's configured period. */
function UpcomingBody({ sheet, now }: { sheet: TimesheetView; now: number }) {
  return <>{groupEntries(sheet.entries.filter(e => e.schedule_conflict_reason !== "excluded")).map(([week, entries]) => <section key={week} className="space-y-2">
    <h3 className="px-1 text-[13px] font-semibold uppercase text-muted-foreground">Week of {fmtDate(week)}</h3>
    <ul className="divide-y divide-border-soft overflow-hidden rounded-2xl border border-border-soft bg-card">{entries.map(e => <EntryCard key={e.id} entry={e} sheet={sheet} now={now} editable={false} hours={hoursBetween(e.scheduled_start, e.scheduled_end)} onPreview={() => {}} onSaved={() => {}} />)}</ul>
  </section>)}{!sheet.entries.length && <p className="p-4 text-sm text-muted-foreground">No shifts scheduled for this pay period.</p>}</>;
}

function SheetBody({ sheet, statusRevalidated, preview, setPreview, now }: { sheet: TimesheetView; statusRevalidated: boolean; preview: Record<string, number>; setPreview: Dispatch<SetStateAction<Record<string, number>>>; now: number }) {
  const selected = useContext(SelectedFamily);
  const draftScope = selected ? `${selected.userId}:${selected.familyId}` : undefined;
  const qc = useQueryClient();
  const resolveConflict = useServerFn(resolveShiftConflict);
  const [adding, setAdding] = useState(() => !!readTimesheetDraft(draftKey(sheet.id, null), draftScope));
  // Display-only hours while an editor is open or a save is refreshing; server stays authoritative.
  const setPreviewFor = (key: string, hours: number | null) =>
    setPreview((p) => {
      const next = { ...p };
      if (hours === null) delete next[key];
      else next[key] = hours;
      return next;
    });
  const editable = statusRevalidated && (sheet.status === "draft" || sheet.status === "needs_correction") && !sheet.before_start && !sheet.read_only;
  const hoursFor = (e: TimesheetEntry) => preview[e.id] ?? hoursBetween(e.actual_start, e.actual_end);
  const refresh = async () => {
    await qc.invalidateQueries({ queryKey: ["my-timesheet"] });
    void qc.invalidateQueries({ queryKey: MY_TIMESHEET_ACTIONS_KEY });
  };
  return (
    <>
      {sheet.read_only ? (
        <p className="rounded-2xl border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
          Timesheets are turned off by your family. Past time cards are kept for your records.
        </p>
      ) : null}
      {sheet.before_start ? (
        <p className="rounded-2xl border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
          This pay period is before your Timesheet start date.
        </p>
      ) : null}
      {sheet.status === "closed" ? (
        <p className="rounded-2xl border border-dashed border-border p-3 text-center text-xs text-muted-foreground">
          This timesheet was closed by the household. It's kept for your records.
        </p>
      ) : null}
      {sheet.status === "needs_correction" ? (
        <div role="alert" className="rounded-2xl border-2 border-destructive bg-destructive/10 p-4 text-sm">
          <p className="font-bold text-destructive">{flaggedByScheduleConflict(sheet) ? "Schedule conflict" : "Correction requested"}</p>
          {flaggedByScheduleConflict(sheet) ? <p className="mt-1">{SCHEDULE_CONFLICT_NOTE}</p> : sheet.parent_note ? <p className="mt-1 whitespace-pre-wrap">{sheet.parent_note}</p> : null}
        </div>
      ) : null}
      <TimesheetConflicts
        entries={sheet.entries}
        onResolve={editable ? async (entry_id, action) => {
          await resolveConflict({ data: { ...(selected ? { family_id: selected.familyId } : {}), timesheet_id: sheet.id, entry_id, action } });
          await refresh();
        } : undefined}
      />

      {editable && sheet.entries.length > 0 && <p className="px-1 text-xs text-muted-foreground">Tap a shift to adjust its hours.</p>}
      {groupEntries(sheet.entries.filter(e => e.schedule_conflict_reason !== "excluded")).map(([week, entries]) => <section key={week} className="space-y-2">
        <h3 className="px-1 text-[13px] font-semibold uppercase text-muted-foreground">Week of {fmtDate(week)}</h3>
        <ul className="divide-y divide-border-soft overflow-hidden rounded-2xl border border-border-soft bg-card">{entries.map(e => <EntryCard key={e.id} entry={e} sheet={sheet} now={now} editable={editable} hours={hoursFor(e)} onPreview={h => setPreviewFor(e.id, h)} onSaved={async () => { await refresh(); setPreviewFor(e.id, null); }} />)}</ul>
      </section>)}
      {!sheet.entries.length && <p className="p-4 text-sm text-muted-foreground">No shifts in this pay period.</p>}

      {editable ? (
        <div className="space-y-3">
          {adding ? (
            <EntryEditor
              sheet={sheet}
              onPreview={(h) => setPreviewFor("new", h)}
              onDone={async () => { setAdding(false); await refresh(); setPreviewFor("new", null); }}
              onCancel={() => { setAdding(false); setPreviewFor("new", null); }}
            />
          ) : (
            <Button variant="outline" className="w-full" onClick={() => setAdding(true)}>
              <Plus className="mr-1 h-4 w-4" /> Add missing shift
            </Button>
          )}

        </div>
      ) : null}
    </>
  );
}

function EntryCard({
  now,
  entry,
  sheet,
  editable,
  hours,
  onPreview,
  onSaved,
}: {
  now: number;
  entry: TimesheetEntry;
  sheet: TimesheetView;
  editable: boolean;
  hours: number;
  onPreview: (hours: number | null) => void;
  onSaved: () => void | Promise<void>;
}) {
  const selected = useContext(SelectedFamily);
  const draftScope = selected ? `${selected.userId}:${selected.familyId}` : undefined;
  const [editing, setEditing] = useState(() => !!readTimesheetDraft(draftKey(sheet.id, entry.id), draftScope));
  const remove = useServerFn(removeTimesheetEntry);
  const navigate = useNavigate();
  const tz = sheet.time_zone;
  // Tap a date to review that day in Calendar's Day view. The tapped date is
  // written as the scoped session anchor before navigating, so it takes
  // precedence over any previously saved Calendar date.
  const openInCalendar = () => {
    const [y = 0, m = 1, d = 1] = entry.work_date.split("-").map(Number);
    writeCalendarAnchor(new Date(y, m - 1, d, 12));
    requestCalendarDayView();
    void navigate({ to: selected ? "/caregiver/calendar" : "/calendar" });
  };
  const status = householdShiftStatus(entry, sheet, now);
  const canEditEntry = editable && !timesheetEntryFullyPaid(entry);
  const adjusted = status === "adjusted" || entry.caregiver_adjusted === true;
  const [viewing, setViewing] = useState(false);
  const close = () => { setEditing(false); setViewing(false); onPreview(null); };
  // Log Hours opens this exact shift once, and only after the existing editability checks pass.
  const logTarget = useContext(LogTargetContext);
  const logOpened = useRef(false);
  useEffect(() => {
    if (logOpened.current || !canEditEntry || !logTarget || entry.event_id !== logTarget.eventId || entry.work_date !== logTarget.workDate) return;
    logOpened.current = true;
    setEditing(true);
  }, [canEditEntry, logTarget, entry.event_id, entry.work_date]);
  return <>
    <ShiftCard workDate={entry.work_date} tz={tz} start={entry.actual_start} end={entry.actual_end} hours={hours} adjusted={adjusted} leave={entryLeaveLabel(entry)} onOpen={() => { if (canEditEntry) setEditing(true); else setViewing(true); }} />
    <Dialog open={(editing && canEditEntry) || viewing} onOpenChange={open => { if (!open) close(); }}>
      <DialogContent mobileViewportSafe className="overflow-y-auto sm:max-w-md" onOpenAutoFocus={e => e.preventDefault()}><DialogHeader><DialogTitle>{canEditEntry ? "Edit hours" : "Shift details"}</DialogTitle><DialogDescription>Times are in {tz}.</DialogDescription></DialogHeader>
        <ShiftDetailsSummary workDate={entry.work_date} tz={tz} adjusted={adjusted} note={entry.note} leave={entryLeaveLabel(entry)}
          scheduled={entry.is_manual ? null : { start: entry.scheduled_start, end: entry.scheduled_end, hours: hoursBetween(entry.scheduled_start, entry.scheduled_end) }}
          actual={entry.is_manual || status === "adjusted" || status === "confirmed" ? { start: entry.actual_start, end: entry.actual_end, hours: hoursBetween(entry.actual_start, entry.actual_end), label: entry.is_manual ? "Added shift" : adjusted ? "Adjusted" : "Entered" } : null} />
        {editing && canEditEntry && <EntryEditor sheet={sheet} entry={entry} hours={hours} onPreview={onPreview} onDone={() => { setEditing(false); void onSaved(); }} onCancel={close} />}
        {canEditEntry && <RemoveShiftAction canRemoveFromCalendar={false} onRemove={async () => {
          try { await remove({ data: { ...(selected ? { family_id: selected.familyId } : {}), timesheet_id: sheet.id, entry_id: entry.id } }); clearTimesheetDraft(draftKey(sheet.id, entry.id), draftScope); close(); toast.success("Shift removed"); void onSaved(); }
          catch (e) { toast.error(e instanceof Error ? e.message : "Could not remove"); throw e; }
        }} />}
        {!canEditEntry && <Button variant="outline" className="w-full" onClick={() => { close(); openInCalendar(); }}>View in Calendar</Button>}
      </DialogContent>
    </Dialog>
  </>;
}

function EntryEditor({
  sheet,
  entry,
  hours,
  onPreview,
  onDone,
  onCancel,
}: {
  sheet: TimesheetView;
  entry?: TimesheetEntry;
  hours?: number;
  onPreview: (hours: number | null) => void;
  onDone: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const selected = useContext(SelectedFamily);
  const draftScope = selected ? `${selected.userId}:${selected.familyId}` : undefined;
  const save = useServerFn(saveTimesheetEntry);
  const key = draftKey(sheet.id, entry?.id);
  const [draft] = useState(() => readTimesheetDraft(key, draftScope));
  const [date, setDate] = useState(draft?.date ?? entry?.work_date ?? sheet.period_start);
  const [start, setStart] = useState(draft?.start ?? entry?.actual_start_local ?? "09:00");
  const [end, setEnd] = useState(draft?.end ?? entry?.actual_end_local ?? "17:00");
  const [note, setNote] = useState(draft?.note ?? entry?.note ?? "");
  const paid = usePaidState(entry, draft?.paid);
  const leave = useLeaveState(entry, sheet.leave, draft?.leave);
  // Session-only draft so a trip to Calendar keeps unsaved values; never saved.
  useEffect(() => {
    writeTimesheetDraft(key, { date, start, end, note, paid: { on: paid.on, hours: paid.hours, note: paid.note }, leave: { sick: leave.sick, pto: leave.pto, noWork: leave.noWork } }, draftScope);
  }, [key, date, start, end, note, paid.on, paid.hours, paid.note, leave.sick, leave.pto, leave.noWork]);
  const cancel = () => { clearTimesheetDraft(key, draftScope); onCancel(); };
  const [busy, setBusy] = useState(false);
  const live = leave.worked(start, end);
  const dirty = !entry || start !== entry.actual_start_local || end !== entry.actual_end_local || note !== (entry.note ?? "") || paid.dirty || leave.dirty;
  useEffect(() => {
    onPreview(live);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);
  return (
    <div className="min-w-0 space-y-3">
      {!entry ? <div className="flex items-center justify-between gap-2 text-sm">
        <p className="min-w-0 truncate font-bold">Add missing shift</p>
        <p className="shrink-0 font-semibold">{formatHoursLabel(hours ?? live)}</p>
      </div> : null}
      <fieldset className="min-w-0 space-y-2"><legend className="text-sm font-semibold">Actual start</legend>
        <div className="grid min-w-0 grid-cols-1 gap-2 min-[380px]:grid-cols-2">
          <div className="min-w-0 space-y-1"><Label htmlFor={`ts-date-${entry?.id ?? "new"}`} className="text-xs">Date</Label><Input id={`ts-date-${entry?.id ?? "new"}`} type="date" className="block w-full min-w-0 max-w-full appearance-none" readOnly={Boolean(entry)} min={sheet.period_start} max={sheet.period_end} value={date} onChange={e => setDate(e.target.value)} /></div>
          <div className="min-w-0 space-y-1"><Label htmlFor={`ts-start-${entry?.id ?? "new"}`} className="text-xs">Time</Label><TimeField id={`ts-start-${entry?.id ?? "new"}`} value={start} onChange={setStart} /></div>
        </div>
      </fieldset>
      <fieldset className="min-w-0 space-y-2"><legend className="text-sm font-semibold">Actual end</legend>
        <div className="grid min-w-0 grid-cols-1 gap-2 min-[380px]:grid-cols-2">
          <div className="min-w-0 space-y-1"><Label htmlFor={`ts-end-date-${entry?.id ?? "new"}`} className="text-xs">Date</Label><Input id={`ts-end-date-${entry?.id ?? "new"}`} type="date" className="block w-full min-w-0 max-w-full appearance-none" readOnly value={date && end <= start ? addDaysKey(date, 1) : date} /></div>
          <div className="min-w-0 space-y-1"><Label htmlFor={`ts-end-${entry?.id ?? "new"}`} className="text-xs">Time</Label><TimeField id={`ts-end-${entry?.id ?? "new"}`} value={end} onChange={setEnd} /></div>
        </div>
      </fieldset>
      <p className="text-sm font-semibold">Actual hours · {formatHoursLabel(live)}</p>
      <div className="space-y-1">
        <Label htmlFor={`ts-note-${entry?.id ?? "new"}`} className="text-xs">Add note (optional)</Label>
        <Input id={`ts-note-${entry?.id ?? "new"}`} className="w-full" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </div>
      <TimesheetLeaveFields id={entry?.id ?? "new"} state={leave} workedHours={live} timesMissing={leave.timesMissing(start, end)} />
      <TimesheetPaidFields id={entry?.id ?? "new"} state={paid} maxHours={live + leave.total} />
      <p className="text-xs text-muted-foreground">{leave.noWork ? "The times above are ignored for a shift that wasn't worked." : "An end time before the start counts as overnight."}</p>
      <div className={entry && !dirty ? "" : "grid grid-cols-2 gap-2"}>
        <Button variant="outline" className={entry && !dirty ? "w-full" : undefined} onClick={cancel} disabled={busy}>Cancel</Button>
        {!entry || dirty ? <Button
          disabled={busy || !dirty || !start || !end || !date || !leave.valid || leave.timesMissing(start, end) || !paid.valid(live + leave.total)}
          onClick={async () => {
            setBusy(true);
            try {
              await save({ data: { ...(selected ? { family_id: selected.familyId } : {}), timesheet_id: sheet.id, entry_id: entry?.id ?? null, work_date: date, start, end, note: note || null, ...paid.payload(), ...leave.payload() } });
              clearTimesheetDraft(key, draftScope);
              await onDone();
            } catch (e) {
              toast.error(e instanceof Error ? e.message : "Could not save");
            } finally {
              setBusy(false);
            }
          }}
        >
          {entry ? "Save changes" : "Add shift"}
        </Button> : null}
      </div>
    </div>
  );
}
