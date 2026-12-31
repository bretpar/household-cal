import {Link} from "@tanstack/react-router";
import {listOwnerSchedules} from "@/lib/schedule-agreement.functions";
import {useScheduleManager} from "./ScheduleManagement";
import { useScheduleDestination } from "./ScheduleDestination";
import { useReviewAccess } from "@/lib/use-review-households";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { formatInTimeZone } from "date-fns-tz";
import { ChevronLeft, ChevronRight, Plus, Save, Trash2, LockKeyhole, ShieldCheck, AlertTriangle, CheckCircle2, Undo2, Redo2, ListChecks, ArrowRight, ChevronDown, Wrench, CircleDashed } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select";
import { groupCaregivers } from "@/lib/caregiver-groups";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { useCalendar } from "@/lib/calendar-store";
import { getVerifiedMembership } from "@/lib/auth-guard";
import { ScheduleReviewDialog } from "@/components/ScheduleReviewDialog";
import { SmartCoverageDialog } from "@/components/SmartCoverageDialog";
import { suggestionToShift, ignoreSuggestion, setNoCare, parentWorkDays } from "@/lib/smart-coverage";
import { computeScheduleCoverage, confirmedCoverageGaps, confirmedCoveredDays, coverageSummary, compactWorkTime, compactClock, resolveParentMember, workHourTimeRanges } from "@/lib/schedule-coverage";
import { cn } from "@/lib/utils";
import { clampSameDayEnd, endAfterStartChange } from "@/lib/event-duration";
import { workInputInstant, workInput } from "@/lib/caregiver-timezone";
import { useScheduleDrag } from "@/hooks/use-schedule-drag";
import { monthDates, shiftMonth, monthlyTemplateFromDraft, previewTemplate, resolveTemplatePreview, appendProposals, proposalNeedsReview, proposalOrphaned, convertOrphanToNew, orphanStatus, orphanLabel, existingMonthShifts, draftSchema, templateSchema, canBuildSchedule,
  editSchedule, hoursByCaregiver, hoursSummaryLines, existingToProposal, deleteDraftShift, undoDraftRemoval, reconcilePublishedDraft, scheduleProposalTone, schedulePublicationStatus, sameIdentity, sameSlot, type ScheduleCommand, type Assignment, type ProposedShift, type ScheduleDraft, type ScheduleTemplate, type ExistingShift } from "@/lib/schedule-builder";
import { loadScheduleWorkspace, saveScheduleDraft, saveScheduleTemplate, deleteScheduleTemplate, applyScheduleBulkChange } from "@/lib/schedule-builder.functions";
import { styleForColor, type FamilyMember } from "@/lib/family-data";
import { createDraftHistory, reconcileDraftHistory, recordDraftChange, replaceDraftHistory, undoDraftChange, redoDraftChange, sameDraft, type ScheduleDraftHistory } from "@/lib/schedule-draft-history";
import { bulkCandidates, bulkCaregiverKey, previewBulkChange, type BulkOperation } from "@/lib/schedule-bulk";

const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const fieldClass = "space-y-1 text-sm font-medium";
const labelDate = (date: string, options: Intl.DateTimeFormatOptions) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });

export function ScheduleBuilder() {
  const { family, role } = useCalendar();
  const [desktop, setDesktop] = useState(false);
  useEffect(() => { const q = window.matchMedia("(min-width: 1024px)"); const update = () => setDesktop(q.matches); update(); q.addEventListener("change", update); return () => q.removeEventListener("change", update); }, []);
  if (!desktop || !canBuildSchedule(role) || !family) return null;
  return <ScheduleWorkspace key={`${getVerifiedMembership()?.userId}:${family.id}`} familyId={family.id} />;
}

function ScheduleWorkspace({ familyId }: { familyId: string }) {
  const load = useServerFn(loadScheduleWorkspace);
  const { events: calendarEvents } = useCalendar();
  const lastEvents = useRef(calendarEvents);
  const [month, setMonth] = useState<string | null>(null);
  const query = useQuery({ queryKey: ["schedule-workspace", getVerifiedMembership()?.userId, familyId, month],
    queryFn: () => load({ data: { familyId, month: month ?? new Date().toISOString().slice(0, 7) } }), refetchOnWindowFocus: true });
  useEffect(() => {
    if (lastEvents.current === calendarEvents) return;
    lastEvents.current = calendarEvents;
    void query.refetch();
  }, [calendarEvents, query.refetch]);
  // Select the initial month from the household clock, not the device clock.
  useEffect(() => { if (query.data && !month) {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: query.data.timeZone, year: "numeric", month: "2-digit" }).formatToParts(new Date());
    setMonth(`${parts.find(p => p.type === "year")?.value}-${parts.find(p => p.type === "month")?.value}`);
  } }, [query.data, month]);
  if (query.isError && !query.data) return <div role="alert" className="space-y-3"><p>Schedule could not be loaded.</p><Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div>;
  if (!query.data || !month) return <p className="py-10 text-muted-foreground">Loading schedule…</p>;
  return <>{query.isError && <div role="alert"><p>Schedule refresh failed. Your local changes are preserved.</p><Button variant="outline" onClick={() => void query.refetch()}>Retry</Button></div>}
    <MonthWorkspace key={`${familyId}:${month}`} familyId={familyId} month={month} data={query.data}
      changeMonth={setMonth} reload={async () => { const result = await query.refetch(); if (result.error) throw result.error; if (!result.data) throw new Error("Schedule could not be loaded."); return result.data; }} /></>;
}
type WorkspaceData = Awaited<ReturnType<typeof loadScheduleWorkspace>>;

function MonthWorkspace({ familyId, month, data, changeMonth, reload }: { familyId: string; month: string; data: WorkspaceData; changeMonth: (m: string) => void; reload: () => Promise<WorkspaceData> }) {
  const { role } = useCalendar();
  const access = useReviewAccess();
  const enabled = access.households.includes(familyId);
  const manager=useScheduleManager(familyId,enabled);
  const agreements=enabled && !!manager.data?.canManage;
  const destination = useScheduleDestination(familyId, data.bundle.family?.babysitter_calendar_source_id ?? null, data.bundle.sources, agreements, reload);
  const [bulkOpen, setBulkOpen] = useState(false);
  const save = useServerFn(saveScheduleDraft); const saveTemplate = useServerFn(saveScheduleTemplate);
  const deleteTemplate = useServerFn(deleteScheduleTemplate);
  const applyBulk = useServerFn(applyScheduleBulkChange);
  const [templateRows, setTemplateRows] = useState(data.templates);
  useEffect(() => { setTemplateRows(data.templates); }, [data.templates]);
  const updateTemplateCache = (update: (rows: WorkspaceData["templates"]) => WorkspaceData["templates"]) => {
    setTemplateRows(update);
  };
  const [draft, setDraft] = useState<ScheduleDraft>(data.draft?.content ?? { shifts: [] });
  const [revision, setRevision] = useState(data.draft?.revision ?? 0);
  const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(""); const [conflict, setConflict] = useState(false);
  const [templateOpen, setTemplateOpen] = useState(false); const [editing, setEditing] = useState<ProposedShift | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [highlightedShiftId, setHighlightedShiftId] = useState<string | null>(null);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [coverageDate, setCoverageDate] = useState<string | null>(null);
  const [gapPopoverDate, setGapPopoverDate] = useState<string | null>(null);
  const draftRef = useRef(draft); const dirtyRef = useRef(false); const savingRef = useRef(false);
  const revisionRef = useRef(revision); const reviewingRef = useRef(false);
  const listSchedules=useServerFn(listOwnerSchedules);
  const scheduleIndex=useQuery({
    queryKey:["owner-reviews",getVerifiedMembership()?.userId,familyId],gcTime:0,enabled,retry:false,
    queryFn:({signal})=>listSchedules({data:{familyId},signal}),
  });
  const monthly=enabled && scheduleIndex.data?.find(item=>item.month===month);
  const historyScope = `${familyId}:${month}`;
  const [history, setHistory] = useState(() => createDraftHistory(historyScope, draft));
  const historyRef = useRef(history);
  const savedDraftRef = useRef(draft);
  const publicationRefreshPending = useRef(false);
  const appliedShiftIds = useRef<string[]>([]);
  const updateHistory = (next: ScheduleDraftHistory) => { historyRef.current = next; setHistory(next); };
  const acceptSaved = (saved: WorkspaceData, resetHistory = false) => {
    const persisted = saved.draft?.content ?? { shifts: [] };
    const content = reconcilePublishedDraft(persisted, appliedShiftIds.current);
    const externalReplacement = (saved.draft?.revision ?? 0) !== revisionRef.current || !sameDraft(savedDraftRef.current, persisted);
    updateHistory(replaceDraftHistory(historyRef.current, historyScope, content, resetHistory || externalReplacement));
    publicationRefreshPending.current = false;
    savedDraftRef.current = persisted;
    draftRef.current = content; dirtyRef.current = !sameDraft(content, persisted);
    revisionRef.current = saved.draft?.revision ?? 0;
    setDraft(content); setRevision(revisionRef.current); setDirty(dirtyRef.current); setConflict(false); setMessage("");
  };
  useEffect(() => {
    if (savingRef.current || publicationRefreshPending.current) return;
    // A cached pre-save response is not an external draft replacement.
    if ((data.draft?.revision ?? 0) < revisionRef.current) return;
    if (!dirtyRef.current) acceptSaved(data);
    else if ((data.draft?.revision ?? 0) !== revision) {
      setConflict(true); setMessage("Another Owner saved this month. Your local changes are preserved. Reload the saved draft to discard them.");
    }
  }, [data]);
  const caregivers = data.bundle.members.filter(m => m.active && !m.removed_at && m.role === "caregiver");
  const dates = monthDates(month);
  const existing = useMemo(() => existingMonthShifts(data.bundle.events.filter(e => e.calendar_source_id === data.bundle.family?.babysitter_calendar_source_id), month, data.timeZone, data.lineage), [data, month]);
  // Use the original occurrence date for lineage, never the moved proposal's
  // destination: another date of the same series remains a separate card.
  const represents = (p: ProposedShift, e: ExistingShift) => {
    const ref = p.existing;
    if (data.publishedEvents[p.id] === e.eventId) return true;
    if (!ref) return false;
    if (ref.occurrenceKey === e.key || (ref.eventId === e.eventId && Date.parse(ref.startAt) === Date.parse(e.startAt))) return true;
    return (ref.splitFromEventId ?? ref.eventId) === (e.splitFromEventId ?? e.eventId)
      && (ref.splitFromDate ?? formatInTimeZone(ref.startAt, data.timeZone, "yyyy-MM-dd")) === (e.splitFromDate ?? e.date);
  };
  const assignmentLabel = (a: Assignment) => a.kind === "caregiver" ? data.bundle.members.find(m => m.id === a.family_member_id)?.name ?? "Former caregiver" : a.kind === "other" ? a.name : "Unassigned";
  const proposalClass = (s: ProposedShift) => ({
    existing: "border-member-sky bg-[color-mix(in_srgb,var(--member-sky)_40%,var(--member-sky-soft))] text-member-sky-ink",
    modified: "border-member-amber bg-[color-mix(in_srgb,var(--member-amber)_40%,var(--member-amber-soft))] text-member-amber-ink",
    new: "border-member-sage bg-[color-mix(in_srgb,var(--member-sage)_40%,var(--member-sage-soft))] text-member-sage-ink",
    conflict: "border-destructive bg-destructive/15 text-destructive",
  })[scheduleProposalTone(s, existing, draft.shifts, data.publishedEvents)];
  const showDraft = (next: ScheduleDraft) => {
    draftRef.current = next; dirtyRef.current = !sameDraft(next, savedDraftRef.current);
    setDraft(next); setDirty(dirtyRef.current); setMessage("");
  };
  const modify = (next: ScheduleDraft) => {
    if (publicationRefreshPending.current) return;
    const changed = recordDraftChange(historyRef.current, next);
    if (changed === historyRef.current) return;
    updateHistory(changed); showDraft(changed.present);
  };
  const travelHistory = (direction: "undo" | "redo") => {
    if (publicationRefreshPending.current || savingRef.current || reviewingRef.current || reviewOpen || editing || templateOpen || coverageOpen || bulkOpen || conflict) return;
    const next = direction === "undo" ? undoDraftChange(historyRef.current) : redoDraftChange(historyRef.current);
    if (next === historyRef.current) return;
    updateHistory(next); showDraft(next.present); setHighlightedShiftId(null);
  };
  const command = (action: ScheduleCommand) => {
    try { modify(editSchedule(draftRef.current, month, action)); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Proposal could not be changed."); }
  };
  const today = formatInTimeZone(new Date(), data.timeZone, "yyyy-MM-dd");
  const isPast = (date: string) => date < today;
  const historical = (dates.at(-1) ?? `${month}-01`) < today;
  const moveProposal = (id: string, date: string) => {
    const current = draftRef.current;
    const source = current.shifts.find(s => s.id === id)?.date ?? existing.find(s => s.key === id)?.date;
    if (isPast(date) || (source && isPast(source))) { setMessage("Past dates are read-only."); return; }
    const proposal = current.shifts.find(s => s.id === id);
    if (proposal) { command({ kind: "move", id, date }); return; }
    const original = existing.find(s => s.key === id);
    if (!original || original.date === date || current.shifts.some(p => represents(p, original))) return;
    try { const shift = existingToProposal(original, crypto.randomUUID());
      modify(editSchedule(current, month, { kind: "keep", shift: { ...shift, date } }));
    } catch (e) { setMessage(e instanceof Error ? e.message : "Shift could not be moved."); }
  };
  const drag = useScheduleDrag(moveProposal);
  const nameOf = (key: string) => key === "other" ? "Other" : data.bundle.members.find(m => m.id === key)?.name ?? "Former caregiver";
  const publishedHours = hoursByCaregiver(existing, month);
  const shownHours = historical ? publishedHours : hoursByCaregiver([...existing.filter(s => !draft.shifts.some(p => represents(p, s)) && !(draft.removals ?? []).filter(x => !data.appliedRemovals.includes(x.id)).some(p => represents(p, s))), ...draft.shifts], month);
  const fmtHours = (h: number) => String(Number(h.toFixed(2)));
  const workDays = useMemo(() => parentWorkDays(month, data.timeZone, data.coverage.settings, data.bundle.events, data.lineage), [data, month]);
  const { coverageGaps, coveredDays, coverageStatus } = useMemo(() => {
    const settings = data.coverage.settings;
    const result = computeScheduleCoverage({ month, timeZone: data.timeZone, settings, draft, existing, lineage: data.lineage,
      workEvents: [data.bundle.events.filter(e => e.calendar_source_id === settings.parents[0].sourceId), data.bundle.events.filter(e => e.calendar_source_id === settings.parents[1].sourceId)] }, data.publishedEvents, data.appliedRemovals);
    return { coverageGaps: confirmedCoverageGaps(result, settings, month), coveredDays: confirmedCoveredDays(result, settings), coverageStatus: coverageSummary(result, settings) };
  }, [data, month, draft, existing]);
  // Hover opens the coverage note for mouse users only; taps use the normal click toggle.
  const gapHoverTimer = useRef<number | null>(null);
  const hoverCoverage = (date: string | null) => {
    if (gapHoverTimer.current != null) { window.clearTimeout(gapHoverTimer.current); gapHoverTimer.current = null; }
    if (date) setGapPopoverDate(date);
    else gapHoverTimer.current = window.setTimeout(() => setGapPopoverDate(null), 200);
  };
  useEffect(() => () => { if (gapHoverTimer.current != null) window.clearTimeout(gapHoverTimer.current); }, []);
  const parentMember = (label: string, sourceId: string | null | undefined) => resolveParentMember(label, sourceId, data.bundle.sources, data.bundle.members);
  const spans = (list: [number, number][]) => list.map(([a, b]) => `${compactWorkTime(a)}–${compactWorkTime(b)}`).join(", ");
  const leave = (action: () => void) => { if (!savingRef.current && (!dirtyRef.current || window.confirm("Discard unsaved draft changes?"))) action(); };
  useEffect(() => { const guard = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); }; window.addEventListener("beforeunload", guard); return () => window.removeEventListener("beforeunload", guard); }, [dirty]);
  async function saveDraft(forReview = false): Promise<boolean> {
    if (publicationRefreshPending.current) { setMessage("Reload the saved draft before making further changes. Published operations cannot be undone."); return false; }
    if (savingRef.current) return false;
    savingRef.current = true;
    setBusy(true); setMessage("");
    try {
      do {
        const submitted = draftRef.current;
        const result = await save({ data: { familyId, month, revision: revisionRef.current, content: submitted } });
        if (result.conflict) {
          setConflict(true);
          setMessage("Another Owner saved this month. Review wasn't opened. Your changes are preserved; reload the saved draft or keep your local changes.");
          return false;
        }
        revisionRef.current = result.revision;
        savedDraftRef.current = submitted;
        setRevision(result.revision); setConflict(false);
        const unchanged = draftRef.current === submitted;
        dirtyRef.current = !unchanged; setDirty(!unchanged);
        setMessage(unchanged ? "" : "Earlier changes saved. Newer edits remain unsaved.");
        // Editing can continue during a save. Review waits for the latest
        // snapshot, using the revision confirmed by the preceding save.
      } while (forReview && dirtyRef.current);
      return !dirtyRef.current;
    } catch (e) {
      const detail = e instanceof Error ? e.message : "Draft could not be saved.";
      setMessage(forReview ? `Review wasn't opened. ${detail} Your unsaved changes are preserved. Try Review Schedule again.` : detail);
      return false;
    } finally { savingRef.current = false; setBusy(false); }
  }
  async function openReview() {
    if (reviewingRef.current || savingRef.current || reviewOpen) return;
    reviewingRef.current = true;
    try {
      if (conflict) { setMessage("Resolve the saved-draft conflict before opening Review. Your changes are preserved."); return; }
      if ((dirtyRef.current || revisionRef.current === 0) && !(await saveDraft(true))) return;
      if (!dirtyRef.current && !savingRef.current) setReviewOpen(true);
    } finally { reviewingRef.current = false; }
  }
  async function reloadSaved() {
    if (savingRef.current || (dirtyRef.current && !window.confirm("Discard unsaved draft changes?"))) return;
    savingRef.current = true; setBusy(true);
    const snapshot = draftRef.current;
    try { const saved = await reload(); if (draftRef.current === snapshot) { acceptSaved(saved, true); setEditing(null); } }
    catch (e) { setMessage(e instanceof Error ? e.message : "Draft could not be loaded."); }
    finally { savingRef.current = false; setBusy(false); }
  }
  const regularId = data.regularCaregiverId;
  const newShift = (date: string): ProposedShift => ({ id: crypto.randomUUID(), date, start: "09:00", end: "17:00", title: "Babysitter", assignment: regularId && caregivers.some(c => c.id === regularId) ? { kind: "caregiver", family_member_id: regularId } : { kind: "none" } });
  const editExisting = (s: ExistingShift) => setEditing(s.allDay || s.date !== s.endDate
    ? { id: crypto.randomUUID(), date: s.date < `${month}-01` ? `${month}-01` : s.date, start: "00:00", end: "23:59", title: s.title, assignment: s.assignment,
        existing: { eventId: s.eventId, occurrenceKey: s.key, startAt: s.startAt, splitFromEventId: s.splitFromEventId, splitFromDate: s.splitFromDate } }
    : existingToProposal(s, crypto.randomUUID()));
  const pendingRemovals = (draft.removals ?? []).filter(s => !data.appliedRemovals.includes(s.id));
  const restoreRemoval = (id: string) => {
    setHighlightedShiftId(null);
    modify(undoDraftRemoval(draftRef.current, id));
  };
  const draftChanged = !historical && (draft.shifts.length > 0 || pendingRemovals.length > 0);
  const hoursLines = hoursSummaryLines(shownHours.total, publishedHours.total, draftChanged);
  const deleteShift = (s: ProposedShift) => { modify(deleteDraftShift(draftRef.current, s, !!s.existing || !!data.publishedEvents[s.id])); setEditing(null); };
  if (access.failed || (enabled && scheduleIndex.isError))
    return <Button variant="outline" onClick={() => void (access.failed ? access.retry() : scheduleIndex.refetch())}>Retry checking schedule access</Button>;
  if (access.pending || (enabled && scheduleIndex.isPending)) return <p>Checking schedule access…</p>;
  if(monthly) return <section className="space-y-3">
    <div className="flex items-center gap-3">
      <Button variant="ghost" size="icon" aria-label="Previous month" onClick={()=>changeMonth(shiftMonth(month,-1))}><ChevronLeft/></Button>
      <h2 className="text-xl font-bold">{labelDate(month+"-01",{month:"long",year:"numeric"})}</h2>
      <Button variant="ghost" size="icon" aria-label="Next month" onClick={()=>changeMonth(shiftMonth(month,1))}><ChevronRight/></Button>
    </div>
    {monthly.status==="published"?<><p>This schedule is finalized. Adjust individual shifts in the calendar.</p><Button asChild><Link to="/calendar">Open Calendar</Link></Button></>:<Button asChild><Link to="/activities" search={{tab:"reviews",scheduleMonth:month}}>Review Schedule</Link></Button>}
  </section>;
  return <div className="space-y-4">
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
      <div className="flex items-center gap-3"><Button variant="ghost" size="icon" aria-label="Previous month" onClick={() => leave(() => changeMonth(shiftMonth(month, -1)))}><ChevronLeft /></Button>
        <div className="min-w-52 text-center"><h2 className="text-xl font-bold">{labelDate(`${month}-01`, { month: "long", year: "numeric" })}</h2><p className="text-xs text-muted-foreground">{schedulePublicationStatus(draft, existing, dirty || conflict, data.publishedEvents, data.appliedRemovals)}</p></div>
        <Button variant="ghost" size="icon" aria-label="Next month" onClick={() => leave(() => changeMonth(shiftMonth(month, 1)))}><ChevronRight /></Button></div>
      <TooltipProvider delayDuration={300}><div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Tooltip><TooltipTrigger asChild><span><Button variant="outline" size="icon" className="h-9 w-9" aria-label="Undo draft change" disabled={busy || conflict || reviewOpen || !!editing || templateOpen || coverageOpen || bulkOpen || history.past.length === 0} onClick={() => travelHistory("undo")}><Undo2 className="h-4 w-4" /></Button></span></TooltipTrigger><TooltipContent>Undo</TooltipContent></Tooltip>
          <Tooltip><TooltipTrigger asChild><span><Button variant="outline" size="icon" className="h-9 w-9" aria-label="Redo draft change" disabled={busy || conflict || reviewOpen || !!editing || templateOpen || coverageOpen || bulkOpen || history.future.length === 0} onClick={() => travelHistory("redo")}><Redo2 className="h-4 w-4" /></Button></span></TooltipTrigger><TooltipContent>Redo</TooltipContent></Tooltip>
        </div>
        <DropdownMenu><DropdownMenuTrigger asChild><Button variant="outline" className="h-9"><Wrench className="h-4 w-4" />Schedule Tools<ChevronDown className="h-4 w-4 opacity-60" /></Button></DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-48">
            <DropdownMenuItem disabled={busy} onSelect={() => setTemplateOpen(true)}><Plus className="h-4 w-4" />Add from Template</DropdownMenuItem>
            {canBuildSchedule(role) && <DropdownMenuItem disabled={busy || conflict || historical} onSelect={() => setBulkOpen(true)}><ListChecks className="h-4 w-4" />Bulk Edit</DropdownMenuItem>}
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={busy} className="text-destructive focus:bg-destructive/10 focus:text-destructive" onSelect={() => {
              if (window.confirm("Clear this draft? Unpublished draft changes will be discarded. Published calendar events will remain unchanged.")) {
                setEditing(null);
                setHighlightedShiftId(null);
                modify({ shifts: [] });
              }
            }}><Trash2 className="h-4 w-4" />Clear Draft</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" className="h-9" disabled={busy || conflict || (!dirty && revision > 0)} onClick={() => void saveDraft()}><Save className="h-4 w-4" />Save Draft</Button>
        <Button className="h-9" disabled={busy} onClick={() => void openReview()}>Review Schedule<ArrowRight className="h-4 w-4" /></Button></div></TooltipProvider>
    </div>
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs">
      <div className="flex min-w-0 flex-wrap items-center gap-2 rounded-md border border-border px-2.5 py-1">
        <span role="status" className="flex min-w-0 items-center gap-1.5 font-medium">{coverageStatus.kind === "covered" ? <><CheckCircle2 className="h-4 w-4 shrink-0 text-success" />All childcare needs covered</>
          : coverageStatus.kind === "gaps" ? <><AlertTriangle className="h-4 w-4 shrink-0 text-destructive" />{coverageStatus.days} {coverageStatus.days === 1 ? "day" : "days"} with coverage gaps</>
          : <><CircleDashed className="h-4 w-4 shrink-0 text-muted-foreground" /><span className="text-muted-foreground">Coverage not yet checked</span></>}</span>
        <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" disabled={busy} onClick={() => { setCoverageDate(null); setCoverageOpen(true); }}><ShieldCheck className="h-3.5 w-3.5" />{coverageStatus.kind === "unchecked" ? "Check Coverage" : "View Coverage"}</Button>
      </div>
      <div className="flex gap-4"><span className="text-member-sky-ink">● Existing</span><span className="text-member-sage-ink">● New</span><span className="text-member-amber-ink">● Modified</span></div>
    </div>
    {message && <div role="status" className="flex items-center gap-3 text-sm"><p>{message}</p>{conflict && <Button variant="outline" disabled={busy} onClick={() => void reloadSaved()}>Reload saved draft</Button>}</div>}
    {destination.picker}
    {enabled && manager.data && !agreements && <p className="text-sm text-muted-foreground">{manager.data.manager?"Only the Schedule Manager can send agreements.":"Choose a Schedule Manager in Settings → Household before sending for review."}</p>}
    {!agreements && !data.bundle.family?.babysitter_calendar_source_id && <p className="text-sm text-muted-foreground">No Babysitter calendar is selected. Drafts can still be saved.</p>}
    <div className="grid grid-cols-7 border-l border-t border-border">
      {weekdays.map(d => <div key={d} className="border-b border-r border-border bg-surface-muted px-2 py-2 text-xs font-semibold">{d}</div>)}
      {Array.from({ length: new Date(`${month}-01T12:00:00Z`).getUTCDay() }, (_, i) => <div key={`empty-${i}`} className="border-b border-r border-border bg-surface-muted/50" />)}
      {dates.map(date => <div key={date} onDragOver={event => { if (!isPast(date)) drag.over(event, date); }} onDrop={event => { if (!isPast(date)) drag.drop(event, date); }} className={cn("flex min-h-28 min-w-0 flex-col gap-1 border-b border-r border-border px-1.5 pb-1.5 pt-1", isPast(date) && "bg-surface-muted/40", drag.dropDate === date && "bg-accent ring-2 ring-inset ring-ring")}>
        <div className="flex items-center justify-between">{isPast(date) ? <><span className="px-1.5 text-base font-semibold leading-6 text-muted-foreground">{Number(date.slice(8))}</span><LockKeyhole className="h-3 w-3 text-muted-foreground" aria-label="Past date, view only" /></> : <><Button variant="ghost" size="sm" className="h-6 px-1.5 text-base font-semibold" aria-label={`Add Shift on ${date}`} onClick={() => setEditing(newShift(date))}>{Number(date.slice(8))}</Button><Button variant="ghost" size="icon" className="h-6 w-6" aria-label={`Add Shift on ${date}`} onClick={() => setEditing(newShift(date))}><Plus className="h-3 w-3" /></Button></>}</div>
        {existing.filter(s => s.date <= date && s.endDate >= date).map(s => {
          const proposal = draft.shifts.find(p => represents(p, s));
          const removal = !historical && pendingRemovals.find(p => represents(p, s));
          const hours = s.allDay ? "All day" : s.date !== s.endDate ? `${s.date.slice(5)} ${compactClock(s.start)} – ${s.endDate.slice(5)} ${compactClock(s.end)}` : `${compactClock(s.start)} – ${compactClock(s.end)}`;
          // Show the published occurrence without adding another draft operation.
          if (!historical && (removal || proposal)) {
            if (!removal && proposal?.date === s.date) return null;
            return <article key={s.key} className="rounded-[4px] border border-destructive bg-destructive/10 px-2 py-1 text-destructive">
              <del className="block break-words text-sm font-semibold">{assignmentLabel(s.assignment)}</del>
              <del className="block text-xs font-medium tabular-nums">{hours}</del>
              {removal ? <Button variant="ghost" size="sm" className="h-6 px-1 text-xs" onClick={() => restoreRemoval(removal.id)}>Restore</Button>
                : <span className="text-xs">Moved to {proposal?.date.slice(5)}</span>}
            </article>;
          }
          return <article key={s.key} draggable={!isPast(s.date) && !s.allDay && s.date === s.endDate && s.start < s.end && !proposal} onDragStart={event => drag.start(event, s.key)} onDragEnd={drag.end} className="relative rounded-[4px] border border-member-sky bg-[color-mix(in_srgb,var(--member-sky)_40%,var(--member-sky-soft))] px-2 py-1 text-member-sky-ink"><Button variant="ghost" draggable={false} disabled={!!proposal}
          className="after:absolute after:inset-0 h-auto w-full min-w-0 justify-start whitespace-normal p-0 text-left text-sm font-semibold leading-5 disabled:opacity-100" title={s.title} aria-label={`Edit ${s.title} on ${date}`}
          onClick={() => editExisting(s)}><span className="line-clamp-2 min-w-0 break-words underline decoration-current decoration-1 underline-offset-2 [overflow-wrap:anywhere]">{assignmentLabel(s.assignment)}</span></Button>
          <p className="break-words text-xs font-medium tabular-nums">{hours}</p></article>;
        })}
        {draft.shifts.filter(s => s.date === date && !historical).sort((a, b) => a.start.localeCompare(b.start)).map(s => <article key={s.id} draggable={!isPast(s.date)} onDragStart={event => drag.start(event, s.id)} onDragEnd={drag.end} className={cn("relative rounded-[4px] border px-2 py-1", proposalClass(s))}>
          <div className="flex items-start gap-1">
            <Button variant="ghost" draggable={false} className="after:absolute after:inset-0 h-auto min-w-0 flex-1 items-start justify-start whitespace-normal p-0 text-left text-sm font-semibold leading-5" title={s.title} aria-label={`Edit proposal ${s.title} on ${date}`} onClick={() => setEditing(s)}><span className="line-clamp-2 min-w-0 break-words underline decoration-current decoration-1 underline-offset-2 [overflow-wrap:anywhere]">{assignmentLabel(s.assignment)}</span></Button>
          </div>
          <p className="break-words text-xs font-medium tabular-nums">{compactClock(s.start)} – {compactClock(s.end)}</p>
          {isPast(s.date) && !proposalOrphaned(s, existing, data.publishedEvents) ? <div className="relative mt-1 space-y-1"><p className="text-xs font-semibold">Past date: not published</p><Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => { command({ kind: "remove", ids: [s.id] }); }}>Discard</Button></div> : null}{proposalOrphaned(s, existing, data.publishedEvents) ? <div className="relative mt-1 space-y-1"><p className="text-xs font-semibold">{orphanLabel[orphanStatus(s, existing, data.referenced, data.checkedEventIds, month, data.publishedEvents) ?? "unresolved"]}</p><div className="flex flex-wrap gap-1"><Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => { command({ kind: "remove", ids: [s.id] }); }}>Discard</Button>{orphanStatus(s, existing, data.referenced, data.checkedEventIds, month, data.publishedEvents) === "deleted" && <Button size="sm" variant="outline" className="h-6 px-2 text-xs" onClick={() => { const r = convertOrphanToNew(draftRef.current, s.id, existing, () => crypto.randomUUID()); modify(r.draft); setMessage(r.added ? "Converted to a new proposed shift. Save and refresh the review." : "Not added: it duplicates an existing shift or proposal."); }}>Convert to new</Button>}</div></div> : null}{proposalNeedsReview(s, existing, draft.shifts, data.publishedEvents) && <p className="mt-1 text-xs">Review: duplicate or overlapping shift</p>}
        </article>)}
        {(() => {
          const rows = (workDays[date] ?? []).flatMap((p, parentIndex) => {
            const times = workHourTimeRanges(p);
            return times.length ? [{ label: p.label, times, member: parentMember(p.label, data.coverage.settings.parents[parentIndex]?.sourceId) }] : [];
          });
          const gap = coverageGaps[date], covered = coveredDays[date];
          if (!rows.length && !gap && !covered) return null;
          return <div className="flex items-center gap-1.5 text-[10px] text-foreground/75">
            <div className="min-w-0 flex-1 space-y-1">
              {rows.map((r, i) => <div key={i} className="flex min-w-0 items-center gap-1.5"><span title={r.label} aria-label={r.label} className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-[9px] font-bold leading-none", styleForColor(r.member?.color).badge)}>{r.member?.initial || r.label.trim().charAt(0).toUpperCase()}</span><div className="min-w-0 flex-1 space-y-0.5 tabular-nums">{r.times.map((time, j) => <p key={j} className="break-words leading-4">{time}</p>)}</div></div>)}
            </div>
            {(gap || covered) && <Popover open={gapPopoverDate === date} onOpenChange={open => setGapPopoverDate(open ? date : null)}><PopoverTrigger asChild><Button variant="ghost" size="icon" aria-label={gap ? `Coverage gap on ${date}` : `Childcare covered on ${date}`} className="h-5 w-5 shrink-0 p-0"
              onPointerEnter={event => { if (event.pointerType === "mouse") hoverCoverage(date); }} onPointerLeave={event => { if (event.pointerType === "mouse") hoverCoverage(null); }}>{gap ? <AlertTriangle className="h-3.5 w-3.5 text-destructive" /> : <CheckCircle2 className="h-3.5 w-3.5 text-success" />}</Button></PopoverTrigger>
              <PopoverContent align="end" className="w-64 space-y-2 p-3 text-xs" onOpenAutoFocus={event => event.preventDefault()} onPointerEnter={event => { if (event.pointerType === "mouse") hoverCoverage(date); }} onPointerLeave={event => { if (event.pointerType === "mouse") hoverCoverage(null); }}>
                {gap ? <>
                  <p className="font-semibold">Coverage gap · {labelDate(date, { month: "short", day: "numeric" })}</p>
                  <p className="tabular-nums">No childcare: {spans(gap.uncovered)}</p>
                  {gap.unassignedOnly.length > 0 && <p>Unassigned shifts don't count as coverage.</p>}
                  <Button variant="outline" size="sm" className="h-7 text-xs" disabled={busy} onClick={() => { setGapPopoverDate(null); setCoverageDate(date); setCoverageOpen(true); }}><ShieldCheck className="h-3 w-3" />Check Coverage for this day</Button>
                </> : covered ? <>
                  <p className="font-semibold">Childcare covered · {labelDate(date, { month: "short", day: "numeric" })}</p>
                  <p className="tabular-nums">Needed {spans(covered.needed)}, fully covered.</p>
                </> : null}
              </PopoverContent></Popover>}
          </div>;
        })()}
      </div>)}
      {Array.from({ length: (7 - (new Date(`${month}-01T12:00:00Z`).getUTCDay() + dates.length) % 7) % 7 }, (_, i) => <div key={`trailing-${i}`} className="border-b border-r border-border bg-surface-muted/50" />)}
    </div>
    <section aria-label="Scheduled hours" className="space-y-1.5 border-y border-border py-3 text-sm">
      <h3 className="font-semibold">{labelDate(`${month}-01`, { month: "long", year: "numeric" })} — Scheduled Hours</h3>
      <p className="flex flex-wrap items-baseline gap-x-4 gap-y-1 tabular-nums">
        <span className="text-xl font-semibold">{hoursLines.total}</span>
        {draftChanged && <span className="text-muted-foreground">{hoursLines.published}</span>}
        {draftChanged && <span className="text-muted-foreground">{hoursLines.change}</span>}
      </p>
      <p className="flex flex-wrap gap-x-4 gap-y-1">{shownHours.rows.sort((a, b) => (a.key === "other" ? 1 : 0) - (b.key === "other" ? 1 : 0) || b.hours - a.hours).map(r => { const pub = publishedHours.rows.find(x => x.key === r.key)?.hours ?? 0;
        return <span key={r.key} className="tabular-nums">{nameOf(r.key)} <strong>{fmtHours(r.hours)}</strong>{draftChanged && pub !== r.hours ? <span className="text-xs text-muted-foreground">({fmtHours(pub)} published)</span> : null}</span>; })}</p>
      {historical && <p className="text-xs text-muted-foreground">Past month · view only. Correct hours through Timesheets.</p>}
    </section>
    {pendingRemovals.length > 0 && <section className="space-y-2 border-t border-border pt-3"><h3 className="text-sm font-semibold">Shifts to Remove</h3>
      {pendingRemovals.map(s => <div key={s.id} data-shift-id={s.id} className={cn("flex items-center justify-between gap-2 rounded-md p-1 text-xs", highlightedShiftId === s.id && "bg-member-amber-soft ring-2 ring-member-amber")}><span>{s.title} · {s.date} · {s.start}–{s.end}</span><Button variant="outline" size="sm" onClick={() => restoreRemoval(s.id)}>Undo deletion</Button></div>)}
    </section>}
    {bulkOpen && canBuildSchedule(role) && <BulkShiftDialog month={month} today={today} draft={draft} existing={existing} mapped={data.publishedEvents} protectedOccurrences={data.protectedOccurrences} caregivers={caregivers} assignmentLabel={assignmentLabel} onClose={() => setBulkOpen(false)} onApply={async (preview, selected, operation) => {
      if (busy || conflict || !canBuildSchedule(role)) throw new Error("Resolve the draft conflict before bulk editing.");
      const snapshot = draftRef.current;
      setBusy(true);
      try {
        const result = await applyBulk({ data: { familyId, month, revision: revisionRef.current, content: snapshot, selected, operation,
          preview: preview.draft, proposalIds: Object.fromEntries(preview.changes.map(c => [c.key, c.before.id])) } });
        if (draftRef.current !== snapshot || publicationRefreshPending.current) throw new Error("The draft changed. Preview again before applying.");
        modify(result.draft); setBulkOpen(false); setMessage(`${result.count} shifts changed in the private draft. Review Schedule before publishing.`);
      } finally { setBusy(false); }
    }} />}
    {templateOpen && <TemplateDialog canManage={role === "owner"} onOpenChange={setTemplateOpen} caregivers={caregivers} templates={templateRows} month={month} today={today} draft={draft} regularCaregiverId={data.regularCaregiverId}
      onBuild={(additions) => {
        const current = draftRef.current;
        const next = appendProposals(current, additions, existing);
        const added = next.shifts.length - current.shifts.length;
        const skipped = additions.length - added;
        if (added > 0) modify(next);
        setTemplateOpen(false);
        setMessage(skipped > 0
          ? added > 0
            ? `Added ${added} ${added === 1 ? "shift" : "shifts"}. ${skipped} already existed and ${skipped === 1 ? "was" : "were"} not duplicated; select an existing shift card to edit it.`
            : "No shifts added. Matching shifts already exist; select an existing shift card to edit it."
          : added > 0 ? `Added ${added} ${added === 1 ? "shift" : "shifts"} from the template.` : "No shifts added for this month.");
      }}
      onSave={async (name, content, selected) => {
        const row = await saveTemplate({ data: { familyId, name, content, ...(selected ? { existing: { id: selected.id, revision: selected.revision } } : {}) } });
        updateTemplateCache(rows => [...rows.filter(t => t.id !== row.id), row].sort((a, b) => a.name.localeCompare(b.name)));
        return row;
      }}
      onDelete={async selected => {
        await deleteTemplate({ data: { familyId, id: selected.id, revision: selected.revision } });
        updateTemplateCache(rows => rows.filter(t => t.id !== selected.id));
      }}
      onReload={async () => (await reload()).templates} />}
    {editing && <ShiftDialog key={editing.id} timeZone={data.timeZone} shift={editing} month={month} caregivers={caregivers} onClose={() => setEditing(null)}
      isNew={!editing.existing && !draft.shifts.some(s => s.id === editing.id)}
      onSave={s => {
        if (isPast(s.date)) { setMessage("Past dates are read-only."); return null; }
        const current = draftRef.current;
        if (!s.existing && !current.shifts.some(x => x.id === s.id)) {
          const next = appendProposals(current, [s], existing);
          if (!next.shifts.some(x => x.id === s.id)) {
            const duplicate = current.shifts.find(p => sameIdentity(s, p) || sameSlot(s, p))
              ?? existing.find(e => !current.shifts.some(p => sameIdentity(p, e)) && (sameIdentity(s, e) || sameSlot(s, e)));
            if (duplicate) return duplicate;
            setMessage("This shift already exists. Select its shift card to edit it.");
            return null;
          }
          modify(next);
          setEditing(null);
          return null;
        }
        command({ kind: "keep", shift: s });
        setEditing(null);
        return null;
      }}
      onEditDuplicate={duplicate => {
        setMessage("");
        if ("key" in duplicate) editExisting(duplicate);
        else setEditing(duplicate);
      }}
      onRemove={isPast(editing.date) || (!!editing.existing && isPast(formatInTimeZone(editing.existing.startAt, data.timeZone, "yyyy-MM-dd"))) ? undefined : () => deleteShift(editing)}
      viewOnly={isPast(editing.date) || (!!editing.existing && isPast(formatInTimeZone(editing.existing.startAt, data.timeZone, "yyyy-MM-dd")))} minDate={today}
      readOnly={!!editing.existing && existing.some(s => represents(editing, s) && (s.allDay || s.date !== s.endDate))} />}
    {coverageOpen && <SmartCoverageDialog familyId={familyId} month={month} timeZone={data.timeZone} coverage={data.coverage} events={data.bundle.events} existing={existing} focusDate={coverageDate} publishedEvents={data.publishedEvents} appliedRemovals={data.appliedRemovals}
      draft={draft} lineage={data.lineage} caregivers={caregivers} regularCaregiverId={data.regularCaregiverId} onClose={() => setCoverageOpen(false)}
      onAdd={(sg, a) => { if (isPast(sg.date)) { setMessage("Past dates are read-only."); return; } const shift = suggestionToShift(sg, a, crypto.randomUUID()); const next = appendProposals(draftRef.current, [shift], existing);
        if (next.shifts.some(x => x.id === shift.id)) modify(next); else setMessage("That shift is already in the draft or on the calendar."); }}
      onDraft={(kind, value) => modify(kind === "ignore" ? ignoreSuggestion(draftRef.current, value) : setNoCare(draftRef.current, value, kind === "noCare"))}
      onSettingsSaved={async () => { await reload(); }} />}
    {reviewOpen && <ScheduleReviewDialog owner={agreements} destinationReady={destination.ready} familyId={familyId} month={month} draft={draft} revision={revision} dirty={dirty} sources={data.bundle.sources} members={data.bundle.members} onClose={() => {setReviewOpen(false); if(enabled)void scheduleIndex.refetch()}} onResolve={id => {
        setReviewOpen(false);
        const shift = draftRef.current.shifts.find(s => s.id === id);
        if (shift) {
          setHighlightedShiftId(null);
          setEditing(shift);
          return;
        }
        setHighlightedShiftId(id);
        requestAnimationFrame(() => document.querySelector(`[data-shift-id="${id}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" }));
      }} onUndoRemoval={async id => {
        modify(undoDraftRemoval(draftRef.current, id));
        if (!(await saveDraft(true))) throw new Error("Undo could not be saved. Your changes are preserved in the builder.");
      }} onPublished={async result => {
        if (!result.appliedShiftIds.length) return;
        appliedShiftIds.current = [...new Set([...appliedShiftIds.current, ...result.appliedShiftIds])];
        const next = reconcileDraftHistory(historyRef.current, result.appliedShiftIds);
        updateHistory(next); showDraft(next.present);
        // Drop committed operations before refreshing, and fence stale saves/history if refresh fails.
        publicationRefreshPending.current = true; setConflict(true);
        setMessage("Reload the saved draft before making further changes. Published operations cannot be undone.");
        const saved = await reload(); acceptSaved(saved, true);
      }} />}
  </div>;
}

function BulkShiftDialog({ month, today, draft, existing, mapped, protectedOccurrences, caregivers, assignmentLabel, onClose, onApply }: {
  month: string; today: string; draft: ScheduleDraft; existing: ExistingShift[]; mapped: Record<string, string>; protectedOccurrences: string[];
  caregivers: FamilyMember[]; assignmentLabel: (a: Assignment) => string; onClose: () => void; onApply: (preview: ReturnType<typeof previewBulkChange>, selected: string[], operation: BulkOperation) => Promise<void>;
}) {
  const candidates = useMemo(() => bulkCandidates(draft, existing, mapped), [draft, existing, mapped]);
  const [selected, setSelected] = useState<string[]>([]);
  const [from, setFrom] = useState(today > `${month}-01` ? today : `${month}-01`);
  const [to, setTo] = useState(monthDates(month).at(-1) ?? from);
  const [caregiver, setCaregiver] = useState("all");
  const [operation, setOperation] = useState<BulkOperation>({ kind: "assign", assignment: { kind: "none" } });
  const [preview, setPreview] = useState<ReturnType<typeof previewBulkChange> | null>(null);
  const [error, setError] = useState("");
  const [applying, setApplying] = useState(false);
  const previewDraft = useRef(draft); const previewExisting = useRef(existing); const previewProtected = useRef(protectedOccurrences);
  const stale = !!preview && (previewDraft.current !== draft || previewExisting.current !== existing || previewProtected.current !== protectedOccurrences);
  const reset = () => { setPreview(null); setError(""); };
  const changeOperation = (next: BulkOperation) => { setOperation(next); reset(); };
  const toggle = (key: string, checked: boolean) => { setSelected(ids => checked ? [...new Set([...ids, key])] : ids.filter(id => id !== key)); reset(); };
  const describe = (s: ProposedShift) => `${s.title} · ${s.start}–${s.end} · ${assignmentLabel(s.assignment)}`;
  return <Dialog open onOpenChange={open => { if (!open && !applying) onClose(); }}><DialogContent className="max-w-3xl" onEditorClose={() => { if (!applying) onClose(); }}>
    <DialogHeader><DialogTitle>Bulk edit shifts · {selected.length} selected</DialogTitle></DialogHeader>
    <fieldset disabled={applying} className="min-h-0 space-y-4 overflow-y-auto">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className={fieldClass}>From<Input type="date" min={today > `${month}-01` ? today : `${month}-01`} max={monthDates(month).at(-1)} value={from} onChange={e => { setFrom(e.target.value); reset(); }} /></label>
        <label className={fieldClass}>Through<Input type="date" min={from} max={monthDates(month).at(-1)} value={to} onChange={e => { setTo(e.target.value); reset(); }} /></label>
        <div className={fieldClass}><label>Caregiver</label><Select value={caregiver} onValueChange={v => { setCaregiver(v); reset(); }}><SelectTrigger aria-label="Filter caregiver"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="all">All caregivers</SelectItem>{caregivers.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}<SelectItem value="other">Other</SelectItem><SelectItem value="none">Unassigned</SelectItem></SelectContent></Select></div>
      </div>
      <div className="flex gap-2"><Button variant="outline" onClick={() => { setSelected(candidates.filter(c => c.shift.date >= today && c.shift.date >= from && c.shift.date <= to && (caregiver === "all" || bulkCaregiverKey(c.shift.assignment) === caregiver)).map(c => c.key)); reset(); }}>Select matching shifts</Button><Button variant="ghost" onClick={() => { setSelected([]); reset(); }}>Clear selection</Button></div>
      <div className="max-h-52 space-y-2 overflow-y-auto border-y border-border py-3">{candidates.map(c => <label key={c.key} className="flex items-start gap-2 text-sm"><Checkbox disabled={c.shift.date < today} checked={selected.includes(c.key)} onCheckedChange={v => toggle(c.key, v === true)} /><span className="min-w-0 break-words">{c.shift.date} · {c.shift.title} · {c.shift.start}–{c.shift.end} · {assignmentLabel(c.shift.assignment)}{"key" in c.shift ? " · Published" : " · Draft"}</span></label>)}{!candidates.length && <p className="text-sm text-muted-foreground">No shifts in this month.</p>}</div>
      <Select value={operation.kind} onValueChange={kind => changeOperation(kind === "times" ? { kind, start: "09:00", end: "17:00" } : kind === "rename" ? { kind, title: "" } : kind === "remove" ? { kind } : { kind: "assign", assignment: { kind: "none" } })}><SelectTrigger aria-label="Bulk operation"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="assign">Replace caregiver</SelectItem><SelectItem value="times">Change start/end times</SelectItem><SelectItem value="rename">Rename titles</SelectItem><SelectItem value="remove">Remove shifts</SelectItem></SelectContent></Select>
      {operation.kind === "assign" && <CaregiverSelect caregivers={caregivers} value={operation.assignment} onChange={assignment => changeOperation({ kind: "assign", assignment })} />}
      {operation.kind === "times" && <div className="grid grid-cols-2 gap-3">{(["start", "end"] as const).map(k => <label key={k} className={fieldClass}>{k === "start" ? "Start" : "End"}<Input type="time" value={operation[k]} onChange={e => changeOperation({ ...operation, [k]: e.target.value })} /></label>)}</div>}
      {operation.kind === "rename" && <label className={cn(fieldClass, "block")}>New title<Input maxLength={200} value={operation.title} onChange={e => changeOperation({ ...operation, title: e.target.value })} /></label>}
      <Button variant="outline" disabled={!selected.length} onClick={() => { try { previewDraft.current = draft; previewExisting.current = existing; previewProtected.current = protectedOccurrences; setPreview(previewBulkChange(draft, month, candidates, selected, operation, existing, today, () => crypto.randomUUID(), mapped, protectedOccurrences)); setError(""); } catch { setPreview(null); setError("Enter a valid title, caregiver and same-day start/end times."); } }}>Preview changes</Button>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {preview && <section className="space-y-2 border-t border-border pt-3"><h3 className="text-sm font-semibold">{preview.changes.length} affected shifts</h3>{preview.changes.map(c => <div key={c.key} className="space-y-1 border-b border-border pb-2 text-sm"><p className="font-semibold">{c.before.date}</p><p className="break-words text-muted-foreground">Before: {describe(c.before)}</p><p className="break-words">After: {c.after ? describe(c.after) : "Remove shift"}</p></div>)}{preview.blockers.map((reason, i) => <p role="alert" key={i} className="text-sm text-destructive">{reason}</p>)}{!preview.changes.length && !preview.blockers.length && <p className="text-sm text-muted-foreground">No changes to apply.</p>}{stale && <p role="alert" className="text-sm text-destructive">The schedule changed. Preview again before applying.</p>}</section>}
    </fieldset>
    <div className="flex justify-end gap-2"><Button variant="ghost" disabled={applying} onClick={onClose}>Cancel</Button><Button disabled={applying || !preview?.ready || stale} onClick={async () => { if (!preview?.ready || stale || applying) return; setApplying(true); setError(""); try { await onApply(preview, selected, operation); } catch (e) { setError(e instanceof Error ? e.message : "Bulk changes could not be applied."); } finally { setApplying(false); } }}>{applying ? "Applying…" : "Apply to Draft"}</Button></div>
  </DialogContent></Dialog>;
}

export function CaregiverSelect({ value, onChange, caregivers }: { value: Assignment; onChange: (a: Assignment) => void; caregivers: FamilyMember[] }) {
  return <div className={fieldClass}><label>Caregiver</label><Select value={value.kind === "caregiver" ? value.family_member_id : value.kind} onValueChange={v => onChange(v === "none" ? { kind: "none" } : v === "other" ? { kind: "other", name: "" } : { kind: "caregiver", family_member_id: v })}><SelectTrigger aria-label="Caregiver"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Unassigned</SelectItem>{groupCaregivers(caregivers, m => m.caregiver_payment_type).map(g => <SelectGroup key={g.key}><SelectLabel>{g.label}</SelectLabel>{g.items.map(m => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}</SelectGroup>)}<SelectItem value="other">Other</SelectItem></SelectContent></Select>{value.kind === "other" && <Input aria-label="Other caregiver name" placeholder="Caregiver name" maxLength={100} value={value.name} onChange={e => onChange({ kind: "other", name: e.target.value })} />}</div>;
}
function ShiftDialog({ shift, month, timeZone, caregivers, isNew, onClose, onSave, onEditDuplicate, onRemove, readOnly: lockedShape = false, viewOnly = false, minDate }: {
  shift: ProposedShift;
  month: string;
  timeZone: string;
  caregivers: FamilyMember[];
  isNew: boolean;
  onClose: () => void;
  onSave: (s: ProposedShift) => ProposedShift | ExistingShift | null | void;
  onEditDuplicate: (shift: ProposedShift | ExistingShift) => void;
  onRemove: (() => void) | undefined;
  readOnly?: boolean;
  viewOnly?: boolean;
  minDate?: string;
}) {
  const readOnly = lockedShape || viewOnly;
  const minDay = minDate && minDate > `${month}-01` ? minDate : `${month}-01`;
  const [value, setValue] = useState(shift);
  const [error, setError] = useState("");
  const [duplicate, setDuplicate] = useState<ProposedShift | ExistingShift | null>(null);
  const changeStart = (date: string, start: string) => {
    try {
      const end = endAfterStartChange(workInputInstant(`${value.date}T${value.start}`, timeZone), workInputInstant(`${value.date}T${value.end}`, timeZone), workInputInstant(`${date}T${start}`, timeZone));
      setValue({ ...value, date, start, end: clampSameDayEnd(date, end ? workInput(end, timeZone) : null) });
      setError("");
    } catch { setValue({ ...value, date, start }); }
  };
  return <Dialog open onOpenChange={v => { if (!v) onClose(); }}><DialogContent>
    <DialogHeader><DialogTitle>{viewOnly ? "Shift details" : isNew ? "Add Shift" : "Edit Shift"}</DialogTitle></DialogHeader>
    <form className="space-y-4" onSubmit={e => {
      e.preventDefault();
      try {
        const parsed = draftSchema.parse({ shifts: [value] });
        const s = parsed.shifts[0];
        if (!s) return;
        const existingDuplicate = onSave(s);
        if (existingDuplicate) {
          setDuplicate(existingDuplicate);
          setError("This shift already exists. Edit the existing shift instead of adding a duplicate.");
        } else setDuplicate(null);
      } catch {
        setDuplicate(null);
        setError("Enter a name, caregiver, and valid same-day start/end times.");
      }
    }}>
      <fieldset disabled={readOnly} className="space-y-4">
        <label className={cn(fieldClass, "block")}>Title<Input value={value.title} maxLength={200} onChange={e => setValue({ ...value, title: e.target.value })} required /></label>
        <label className={cn(fieldClass, "block")}>Date<Input type="date" min={minDay} max={monthDates(month).at(-1)} value={value.date} onChange={e => changeStart(e.target.value, value.start)} required /></label>
        <div className="grid grid-cols-2 gap-3">{(["start", "end"] as const).map(k => <label key={k} className={fieldClass}>{k === "start" ? "Start" : "End"}<Input type="time" value={value[k]} onChange={e => k === "start" ? changeStart(value.date, e.target.value) : setValue({ ...value, end: e.target.value })} required /></label>)}</div>
        <CaregiverSelect value={value.assignment} onChange={a => setValue({ ...value, assignment: a })} caregivers={caregivers} />
      </fieldset>
      {viewOnly ? <p className="text-xs text-muted-foreground">Past dates are view only. Correct historical hours through Timesheets.</p> : lockedShape && <p className="text-xs text-muted-foreground">Only deletion of this selected shift is available here.</p>}
      {error && <div role="alert" className="space-y-2 text-sm text-destructive"><p>{error}</p>{duplicate && <Button type="button" variant="outline" size="sm" onClick={() => onEditDuplicate(duplicate)}>Edit existing shift</Button>}</div>}
      <div className="flex justify-between gap-2">{onRemove ? <Button type="button" variant="ghost" onClick={onRemove}><Trash2 className="h-4 w-4" />Delete Shift</Button> : <span />}<Button type="submit" disabled={readOnly}>{isNew ? "Add Shift" : "Save Changes"}</Button></div>
    </form>
  </DialogContent></Dialog>;
}
type SavedTemplate = WorkspaceData["templates"][number];
function TemplateDialog({ canManage, onOpenChange, caregivers, templates, onBuild, onSave, onDelete, onReload, month, today, draft, regularCaregiverId }: {
  canManage: boolean;
  onOpenChange: (v: boolean) => void; caregivers: FamilyMember[]; templates: SavedTemplate[];
  onBuild: (shifts: ProposedShift[]) => void;
  onSave: (name: string, t: ScheduleTemplate, selected?: SavedTemplate) => Promise<SavedTemplate>;
  onDelete: (selected: SavedTemplate) => Promise<void>; onReload: () => Promise<SavedTemplate[]>;
  month: string; today: string; draft: ScheduleDraft; regularCaregiverId: string | null;
}) {
  const blank = (): ScheduleTemplate => ({ assignment: regularCaregiverId && caregivers.some(c => c.id === regularCaregiverId) ? { kind: "caregiver", family_member_id: regularCaregiverId } : { kind: "none" }, weekdays: [1,2,3,4,5].map(day => ({ day, start: "09:00", end: "17:00" })) });
  const [value, setValue] = useState<ScheduleTemplate>(blank);
  const [name, setName] = useState(""); const [error, setError] = useState(""); const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(templates);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = saved.find(t => t.id === selectedId);
  const [preview, setPreview] = useState<ReturnType<typeof previewTemplate> | null>(null);
  const [unmappedChoices, setUnmappedChoices] = useState<Record<number, string | null>>({});
  const resolvedPreview = useMemo(() => preview ? resolveTemplatePreview(month, value, preview, unmappedChoices, () => crypto.randomUUID(), today) : null, [month, value, preview, unmappedChoices, today]);
  const change = (next: ScheduleTemplate) => { setValue(next); setPreview(null); setUnmappedChoices({}); setError(""); };
  const assignmentLabel = (a: Assignment) => a.kind === "caregiver" ? caregivers.find(c => c.id === a.family_member_id)?.name ?? "Former caregiver" : a.kind === "other" ? a.name : "Unassigned";
  const persist = async (update: boolean) => {
    setBusy(true); setError("");
    try {
      const row = await onSave(name, templateSchema.parse(value), update ? selected : undefined);
      setSaved(rows => [...rows.filter(t => t.id !== row.id), row].sort((a, b) => a.name.localeCompare(b.name)));
      setSelectedId(row.id); setName(row.name); setError("Template saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Template could not be saved."); }
    finally { setBusy(false); }
  };
  return <Dialog open onOpenChange={open => { if (!busy) onOpenChange(open); }}><DialogContent className="max-w-2xl" onEditorClose={() => { if (!busy) onOpenChange(false); }}><DialogHeader><DialogTitle>Schedule templates</DialogTitle></DialogHeader>
    <div className="min-h-0 overflow-y-auto space-y-4">
    <fieldset disabled={busy} className="space-y-4">
      <Select value={selectedId ?? "new"} onValueChange={id => { const t = saved.find(t => t.id === id); setSelectedId(t?.id ?? null); setName(t?.name ?? ""); change(t?.content ?? blank()); }}>
        <SelectTrigger aria-label="Saved templates"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="new">New weekly template</SelectItem>{saved.map(t => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}</SelectContent>
      </Select>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={!draft.shifts.length} onClick={() => { try { change(monthlyTemplateFromDraft(month, draft)); } catch (e) { setError(e instanceof Error ? e.message : "Could not capture this draft."); } }}>Use monthly draft</Button>
        <Button variant="ghost" onClick={async () => { setBusy(true); try { setSaved(await onReload()); setSelectedId(null); setName(""); change(blank()); } catch { setError("Templates could not be refreshed. Your changes remain here."); } finally { setBusy(false); } }}>Reload templates</Button>
      </div>
      {"kind" in value ? <section className="space-y-2">
        <h3 className="text-sm font-semibold">Monthly draft · {value.sourceMonth}</h3>
        {value.entries.map((entry, index) => <p key={index} className="text-sm">{entry.title} · {entry.occurrence}{["st", "nd", "rd"][entry.occurrence - 1] ?? "th"} {weekdays[entry.day]} · {entry.start}–{entry.end} · {assignmentLabel(entry.assignment)}</p>)}
      </section> : <>
        <section className="space-y-2"><h3 className="text-sm font-semibold">Default caregiver</h3><CaregiverSelect value={value.assignment} onChange={assignment => change({ ...value, assignment })} caregivers={caregivers} /></section>
        <div className="space-y-3">{weekdays.map((day, i) => {
          const row = value.weekdays.find(w => w.day === i);
          return <div key={day} className="space-y-2 border-b border-border pb-3">
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] items-center gap-2"><label className="flex min-w-0 items-center gap-2 text-sm"><Checkbox checked={!!row} onCheckedChange={checked => change({ ...value, weekdays: checked ? [...value.weekdays, { day: i, start: "09:00", end: "17:00" }] : value.weekdays.filter(w => w.day !== i) })} />{day}</label>
              {(["start", "end"] as const).map(k => <Input key={k} type="time" className="min-w-0 px-2 tabular-nums" aria-label={`${day} ${k}`} disabled={!row} value={row?.[k] ?? (k === "start" ? "09:00" : "17:00")} onChange={e => change({ ...value, weekdays: value.weekdays.map(w => w.day === i ? { ...w, [k]: e.target.value } : w) })} />)}
            </div>
            {row && <div className="space-y-2"><label className="flex items-center gap-2 text-xs"><Checkbox checked={!!row.assignment} onCheckedChange={checked => change({ ...value, weekdays: value.weekdays.map(w => { if (w.day !== i) return w; const { assignment: _assignment, ...base } = w; return checked ? { ...base, assignment: value.assignment } : base; }) })} />Override caregiver for {day}</label>{row.assignment && <CaregiverSelect value={row.assignment} caregivers={caregivers} onChange={assignment => change({ ...value, weekdays: value.weekdays.map(w => w.day === i ? { ...w, assignment } : w) })} />}</div>}
          </div>;
        })}</div>
      </>}
      {canManage && <><label className={cn(fieldClass, "block")}>Template name<Input value={name} maxLength={80} onChange={e => setName(e.target.value)} /></label>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" disabled={!name.trim()} onClick={() => void persist(false)}>Save as new template</Button>
        {selected && <><Button variant="outline" disabled={!name.trim()} onClick={() => { if (window.confirm(`Update “${selected.name}”? Existing drafts and published events will not change.`)) void persist(true); }}>Update template</Button><Button variant="ghost" onClick={async () => { if (!window.confirm(`Delete “${selected.name}”? Existing drafts and published events will remain unchanged.`)) return; setBusy(true); try { await onDelete(selected); setSaved(rows => rows.filter(t => t.id !== selected.id)); setSelectedId(null); setName(""); setError("Template deleted."); } catch (e) { setError(e instanceof Error ? e.message : "Template could not be deleted."); } finally { setBusy(false); } }}><Trash2 className="h-4 w-4" />Delete template</Button></>}
      </div></>}
      <Button variant="outline" onClick={() => { try { setPreview(previewTemplate(month, value, () => crypto.randomUUID())); setUnmappedChoices({}); setError(""); } catch { setError("Choose weekdays, valid same-day times, and a caregiver name if Other."); } }}>Preview dates in {month}</Button>
    </fieldset>
    {preview && <section className="space-y-2 border-t border-border pt-3">
      <h3 className="text-sm font-semibold">Mapped dates · {month}</h3>
      {resolvedPreview?.shifts.map(s => <p key={s.id} className={cn("text-sm", s.date < today && "text-muted-foreground")}>{s.date} · {s.title} · {s.start}–{s.end} · {assignmentLabel(s.assignment)}{s.date < today ? " · Past date — not added" : ""}</p>)}
      {preview.unmapped.map(s => <div key={s.index} className="space-y-2 border-t border-border pt-3">
        <p className="text-sm text-destructive">Cannot map: {s.title} · occurrence {s.occurrence} of {weekdays[s.day]} is absent in {month}.</p>
        <label className={cn(fieldClass, "block")}>Choose a date for {s.title}<Input type="date" min={today > `${month}-01` ? today : `${month}-01`} max={monthDates(month).at(-1)} value={unmappedChoices[s.index] ?? ""} disabled={busy || unmappedChoices[s.index] === null} onChange={e => setUnmappedChoices(choices => ({ ...choices, [s.index]: e.target.value }))} /></label>
        <label className="flex items-start gap-2 text-sm"><Checkbox checked={unmappedChoices[s.index] === null} onCheckedChange={v => setUnmappedChoices(choices => ({ ...choices, [s.index]: v === true ? null : "" }))} disabled={busy} />Leave this shift out of this draft</label>
        {unmappedChoices[s.index] === null ? <p className="text-xs text-muted-foreground">Explicitly left out · saved template unchanged</p> : resolvedPreview?.unresolved.includes(s.index) ? <p className="text-xs text-muted-foreground">Choose a non-past date in {month}, or explicitly leave this shift out.</p> : <p className="text-xs">Chosen date: {unmappedChoices[s.index]} · saved template unchanged</p>}
      </div>)}
      <Button disabled={busy || !resolvedPreview || resolvedPreview.unresolved.length > 0 || !resolvedPreview.shifts.some(s => s.date >= today)} onClick={() => { if (resolvedPreview && resolvedPreview.unresolved.length === 0) onBuild(resolvedPreview.shifts.filter(s => s.date >= today)); }}>Add mapped shifts to draft</Button>
    </section>}
    {error && <p role="status" className="text-sm">{error}</p>}
    </div>
  </DialogContent></Dialog>;
}