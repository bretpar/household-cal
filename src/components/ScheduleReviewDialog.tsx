import {useNavigate} from "@tanstack/react-router";
import { useReviewHouseholds } from "@/components/ScheduleNotices";

import { respondToSchedule } from "@/lib/schedule-agreement.functions";
import { toast } from "sonner";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { AlertTriangle, ChevronDown, CheckCircle2, RefreshCw, Repeat2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { hoursByCaregiver, shiftConfirmed, type Assignment, type ScheduleDraft } from "@/lib/schedule-builder";
import type { PublishPlan, PublishPlanOp } from "@/lib/schedule-publish";
import { groupPlanOps, originalVerified, reviewReadiness } from "@/lib/schedule-review";
import { executeSchedulePublish, getSchedulePublishGate, planSchedulePublish } from "@/lib/schedule-publish.functions";
import type { PublishExecutionResult } from "@/lib/schedule-publish.server";
import type { CalendarSource, FamilyMember } from "@/lib/family-data";

type Preview = {
  babysitterSourceId: string | null;
  approvers: string[] | null;
  draftId: string;
  revision: number;
  plan: PublishPlan;
  eventVersions: Record<string, string>;
  previewId: string;
};

const labelDate = (date: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
const shortDate = (date: string) => labelDate(date, { weekday: "short", month: "short", day: "numeric" });
const sameAssignment = (a: Assignment, b: Assignment) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Desktop Review & Publish dialog for the Babysitter Schedule Builder.
 * Read-only: it classifies the saved draft through the owner-authorized
 * server preview and collects explicit confirmation per category (changes,
 * additions, removals). Publishing itself stays a separate explicit action —
 * no calendar, Google, or Timesheet writes happen here.
 */
export function ScheduleReviewDialog({ destinationReady, owner, familyId, month, draft, revision, dirty, sources, members, onClose, onResolve, onUndoRemoval, onPublished }: {
  owner?: boolean;
  destinationReady?: boolean;
  familyId: string;
  month: string;
  draft: ScheduleDraft;
  revision: number;
  dirty: boolean;
  sources: CalendarSource[];
  members: FamilyMember[];
  onClose: () => void;
  onResolve: (shiftId: string) => void;
  onUndoRemoval: (id: string) => Promise<void>;
  onPublished: (result: PublishExecutionResult) => Promise<void>;
}) {
  const scheduleAgreementsEnabled = useReviewHouseholds().includes(familyId);
  const loadPreview = useServerFn(planSchedulePublish);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const loadRef = useRef(loadPreview);
  loadRef.current = loadPreview;
  const [preview, setPreview] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [confirmed, setConfirmed] = useState<ReadonlySet<string>>(new Set());
  const [intent, setIntent] = useState<"send" | "publish" | null>(null);
  const navigate=useNavigate();
  const propose=useServerFn(respondToSchedule);
  const [sending,setSending]=useState(false);
  const sendingRef=useRef(false);
  async function sendForReview(){
    if(intent !== "send" || !canSend || !gateOpen || controlsLocked || !destinationReady || !preview||!readiness?.ready||stale||publishing||sendingRef.current)return;
    sendingRef.current=true;setSending(true);setError("");
    try{
      const receipt=await propose({data:{action:"propose",familyId,month,agreementId:preview.previewId,requestId:preview.previewId,
        previewId:preview.previewId,draftId:preview.draftId,draftRevision:preview.revision,comments:[]}});
      if(receipt.existing || receipt.agreementId!==preview.previewId || receipt.status==="published"){
        onClose();
        if(receipt.status==="published")void navigate({to:"/calendar"});
        else void navigate({to:"/activities",search:{tab:"reviews",scheduleMonth:month}});
        return;
      }
      toast.success("Sent for review. Waiting for caregiver approval.");
      onClose();
    }catch{setError("Could not confirm sending. Check Schedule reviews for an existing request, then refresh the preview and verify caregiver access.");}
    finally{sendingRef.current=false;setSending(false);}
  }
  const gateFn = useServerFn(getSchedulePublishGate);
  const publishFn = useServerFn(executeSchedulePublish);
  const [gateOpen, setGateOpen] = useState(false);
  const [gateLoading, setGateLoading] = useState(true);
  const [publishing, setPublishing] = useState(false);
  const [result, setResult] = useState<PublishExecutionResult | null>(null);
  useEffect(() => {
    setGateLoading(true);
    gateFn({ data: { familyId } }).then((g) => setGateOpen(g.enabled)).catch(() => setGateOpen(false)).finally(() => setGateLoading(false));
  }, [familyId, gateFn]);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    setIntent(null);
    setConfirmed(new Set());
    setResult(null);
    try {
      const next = await loadRef.current({ data: { familyId, month } });
      setPreview(next);
      setConfirmed(new Set(next.plan.ops.filter(op => {
        const shift = draftRef.current.shifts.find(s => s.id === op.shiftId);
        return op.kind === "update" && originalVerified(op) && !!shift && shiftConfirmed(shift, op.original?.eventVersion);
      }).map(op => op.shiftId)));
    } catch (e) {
      setPreview(null);
      setError(e instanceof Error ? e.message : "The review preview could not be loaded.");
    } finally {
      setLoading(false);
    }
  }, [familyId, month]);
  useEffect(() => { void refresh(); }, [refresh]);

  // The preview classifies the saved draft. Unsaved local edits — or another
  // Owner saving a newer revision — make it stale until saved and refreshed.
  const stale = !result && (dirty || (preview !== null && preview.revision !== revision));
  const groups = preview ? groupPlanOps(preview.plan) : null;
  const readiness = preview ? reviewReadiness(preview.plan, confirmed, stale) : null;

  const shiftById = useMemo(() => new Map([...draft.shifts, ...(draft.removals ?? [])].map((s) => [s.id, s])), [draft]);
  const assignmentLabel = (a: Assignment) =>
    a.kind === "caregiver"
      ? members.find((m) => m.id === a.family_member_id)?.name ?? "Former caregiver"
      : a.kind === "other"
        ? a.name
        : "Unassigned";

  const publish = async () => {
    if (intent !== "publish" || !gateOpen || controlsLocked || !preview || !readiness?.ready || sendingRef.current) return;
    setPublishing(true);
    setError("");
    try {
      const published = await publishFn({ data: {
        familyId, month, revision: preview.revision, previewId: preview.previewId,
        reviewedShiftIds: [...confirmed], reviewedEventVersions: preview.eventVersions,
      } });
      setResult(published);
      if (published.appliedShiftIds.length > 0) {
        try { await onPublished(published); }
        catch { setError("Published operations are saved, but the builder couldn't refresh. Return to the builder and reload it before making further changes."); }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Publishing failed. Nothing new was confirmed.");
    } finally {
      setPublishing(false);
    }
  };
  const googleLabel: Record<PublishExecutionResult["google"]["status"], string> = {
    not_applicable: "Google: not connected for these shifts",
    pending: "Google sync pending — it will finish in the background",
    synced: "Google Calendar synced",
    needs_attention: "Google sync needs attention",
  };

  // Group approval translates into the same per-operation confirmation ids the
  // server already requires; it never bypasses conflicts, stale previews or
  // unverified originals.
  const confirmGroup = (ops: PublishPlanOp[], checked: boolean) =>
    setConfirmed((prev) => {
      const next = new Set(prev);
      for (const op of ops) {
        if (checked) next.add(op.shiftId);
        else next.delete(op.shiftId);
      }
      return next;
    });
  const groupState = (ops: PublishPlanOp[]): boolean | "indeterminate" => {
    const done = ops.filter((op) => confirmed.has(op.shiftId)).length;
    if (ops.length === 0 || done === 0) return false;
    return done === ops.length ? true : "indeterminate";
  };
  const controlsLocked = loading || sending || publishing || !!result || stale;
  const approvers = preview?.approvers ?? [];
  const canSend = owner && scheduleAgreementsEnabled && approvers.length > 0;
  const memberName = (id: string) => assignmentLabel({ kind: "caregiver", family_member_id: id });
  const recipients = approvers.length === 1 ? memberName(approvers[0]!) : `${approvers.length} caregivers`;
  const destination = sources.find(s => s.id === preview?.babysitterSourceId);
  const byId = new Map(draft.shifts.map(s => [s.id, s]));
  const kept = groups?.unchanged.flatMap(op => byId.get(op.shiftId) ?? []) ?? [];
  const unchanged = kept.length + (preview?.plan.preserved.length ?? 0);
  const scheduled = [
    ...(preview?.plan.preserved ?? []), ...kept,
    ...(groups ? [...groups.creates, ...groups.updates].flatMap(op => byId.get(op.shiftId) ?? []) : []),
  ];
  const hours = hoursByCaregiver(scheduled, month).total;
  const names = new Set(scheduled.map(s => assignmentLabel(s.assignment)));
  for (const op of [...(groups?.updates ?? []), ...(groups?.excludes ?? [])]) {
    if (op.original) names.add(assignmentLabel(op.original.assignment));
  }
  const invalidOriginal = [...(groups?.updates ?? []), ...(groups?.excludes ?? [])].some(op => !originalVerified(op));
  const blocked = controlsLocked || gateLoading || !gateOpen || !groups || !!groups.conflicts.length || invalidOriginal
    || !(groups.creates.length + groups.updates.length + groups.excludes.length);

  const groupHeader = (title: string, ops: PublishPlanOp[], label: string, tone: string) => (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className={cn("text-sm font-semibold", tone)}>{title} ({ops.length})</h3>
      <label className="flex shrink-0 cursor-pointer items-center gap-2 text-xs font-medium">
        <Checkbox
          checked={groupState(ops)}
          disabled={controlsLocked}
          aria-label={label}
          onCheckedChange={(v) => confirmGroup(ops, v === true)}
        />
        {label}
      </label>
    </div>
  );

  const updateRow = (op: PublishPlanOp) => {
    const after = shiftById.get(op.shiftId);
    // Server-reviewed, version-bound original only; never builder-cached data.
    const before = originalVerified(op) ? op.original! : undefined;
    if (!after || !before) {
      return <li key={op.shiftId} className="px-3 py-1.5 text-xs text-muted-foreground">Shift detail could not be verified — refresh the preview.</li>;
    }
    const timeChanged = before.start !== after.start || before.end !== after.end;
    const dateChanged = before.date !== after.date;
    const caregiverChanged = !sameAssignment(before.assignment, after.assignment);
    const titleChanged = before.title !== after.title;
    return (
      <li key={op.shiftId} className="space-y-0.5 px-3 py-1.5 text-xs">
        <p className="flex flex-wrap items-center gap-x-1.5 font-semibold">
          <span className="tabular-nums">{shortDate(after.date)}</span>
          <span className="min-w-0 truncate">{after.title}</span>
          <span className="font-normal text-muted-foreground">{after.start}–{after.end} · {assignmentLabel(after.assignment)}</span>
          {before.recurring && (
            <span className="inline-flex items-center gap-0.5 font-normal text-muted-foreground">
              <Repeat2 className="h-3 w-3" aria-label="Recurring shift" />
              this occurrence only
            </span>
          )}
        </p>
        {(timeChanged || dateChanged || caregiverChanged || titleChanged) && (
          <p className="flex flex-wrap gap-x-3 text-muted-foreground tabular-nums">
            {timeChanged && <span>Time: {before.start}–{before.end} → {after.start}–{after.end}</span>}
            {dateChanged && <span>Moved from {shortDate(before.date)}</span>}
            {caregiverChanged && <span>Caregiver: {assignmentLabel(before.assignment)} → {assignmentLabel(after.assignment)}</span>}
            {titleChanged && <span>Name: {before.title} → {after.title}</span>}
          </p>
        )}
      </li>
    );
  };

  const conflictRow = (op: PublishPlanOp) => {
    const shift = shiftById.get(op.shiftId);
    return (
      <li key={op.shiftId} className="space-y-1.5 px-3 py-2 text-xs">
        <p className="flex flex-wrap items-center gap-x-1.5 font-semibold text-destructive">
          <AlertTriangle className="h-3 w-3 shrink-0" />
          <span className="tabular-nums">{shift ? shortDate(shift.date) : "Proposal"}</span>
          <span className="min-w-0 truncate">{shift ? shift.title : "Shift"}</span>
          {shift && <span className="font-normal tabular-nums">{shift.start}–{shift.end}</span>}
        </p>
        <p className="text-muted-foreground">
          {op.reason ?? "This proposal conflicts with the current calendar."} The existing calendar shift stays unchanged.
        </p>
        <Button variant="outline" size="sm" className="h-7 px-2 text-xs" disabled={controlsLocked} onClick={() => onResolve(op.shiftId)}>
          Edit / Resolve
        </Button>
      </li>
    );
  };

  const undoRemoval = async (id: string) => {
    if (controlsLocked) return;
    setLoading(true); setError("");
    try { await onUndoRemoval(id); await refresh(); }
    catch (e) { setPreview(null); setError(e instanceof Error ? e.message : "Undo could not be saved."); setLoading(false); }
  };

  const excludeRow = (op: PublishPlanOp) => {
    const before = op.original;
    return (
      <li key={op.shiftId} className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs">
        <p className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          <span className="font-semibold tabular-nums">{before ? shortDate(before.date) : "Shift to remove"}</span>
          <span className="min-w-0 truncate">{before?.title ?? "Shift"}</span>
          <span className="font-normal tabular-nums text-muted-foreground">
            {before ? (before.allDay ? "All day" : `${before.start}–${before.end}`) : ""}
            {before ? ` · ${assignmentLabel(before.assignment)}` : ""}
          </span>
          {before?.recurring && <span className="font-normal text-muted-foreground">this occurrence only</span>}
        </p>
        <Button variant="outline" size="sm" className="h-6 shrink-0 px-2 text-xs" disabled={controlsLocked} onClick={() => void undoRemoval(op.shiftId)}>
          Undo
        </Button>
      </li>
    );
  };

  const createRow = (op: PublishPlanOp) => {
    const shift = shiftById.get(op.shiftId);
    if (!shift) return null;
    return (
      <li key={op.shiftId} className="px-3 py-1.5 text-xs">
        <span className="font-semibold tabular-nums">{shortDate(shift.date)}</span>
        <span className="mx-1.5 min-w-0 truncate">{shift.title}</span>
        <span className="tabular-nums text-muted-foreground">{shift.start}–{shift.end} · {assignmentLabel(shift.assignment)}</span>
      </li>
    );
  };

  const listClass = "divide-y divide-border rounded-md border border-border";

  return (
    <Dialog open onOpenChange={(open) => { if (!open && !publishing && !sending) onClose(); }}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Review Schedule — {labelDate(`${month}-01`, { month: "long", year: "numeric" })}</DialogTitle>
        </DialogHeader>
        <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1">
          {stale && preview && (
            <div role="alert" className="rounded-md border border-member-amber bg-member-amber-soft p-3 text-xs text-member-amber-ink">
              {dirty
                ? "You have unsaved draft changes. This review reflects the last saved draft — save the draft, then refresh the preview."
                : "The saved draft changed since this preview was made. Refresh the preview before reviewing."}
            </div>
          )}

          {loading && <p className="py-8 text-center text-sm text-muted-foreground">Loading review…</p>}
          {error && !loading && (
            <div role="alert" className="space-y-3">
              <p className="text-sm text-destructive">{error}</p>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => void refresh()}>Retry</Button>
                <Button variant="ghost" onClick={onClose}>Return to builder</Button>
              </div>
            </div>
          )}

          {preview && groups && !loading && !result && (
            <>
              <div className="space-y-1 text-sm">
                <p className="font-medium">{[...names].join(", ") || "No assigned caregiver"}</p>
                <p className="text-muted-foreground">Calendar · {destination?.name ?? "No calendar selected"}</p>
                <p className="text-lg font-semibold tabular-nums">
                  {scheduled.length} scheduled {scheduled.length === 1 ? "shift" : "shifts"} · {Number(hours.toFixed(2))} {hours === 1 ? "hour" : "hours"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2 text-xs font-medium">
                {([
                  ["Unchanged", unchanged, "bg-member-sky-soft text-member-sky-ink"],
                  ["Modified", groups.updates.length, "bg-member-amber-soft text-member-amber-ink"],
                  ["Added", groups.creates.length, "bg-member-sage-soft text-member-sage-ink"],
                  ["Removed", groups.excludes.length, "bg-destructive/10 text-destructive"],
                ] as const).map(([label, value, tone]) => (
                  <span key={label} className={cn("rounded-md px-2 py-1 tabular-nums", tone)}>{value} {label}</span>
                ))}
              </div>
              {groups.conflicts.length > 0 ? (
                <p role="alert" className="text-sm text-destructive">
                  {groups.conflicts.length} {groups.conflicts.length === 1 ? "conflict" : "conflicts"} · Open View Changes to resolve.
                </p>
              ) : invalidOriginal ? (
                <p role="alert" className="text-sm text-destructive">Some original shifts could not be verified. Refresh the review.</p>
              ) : !stale && (
                <p className="flex items-center gap-1.5 text-sm text-member-sage-ink"><CheckCircle2 className="h-4 w-4" />No conflicts</p>
              )}
              <details key={intent ?? "summary"} className="group space-y-2 text-sm">
                <summary className="flex cursor-pointer list-none items-center gap-1 font-medium">
                  <ChevronDown className="h-4 w-4 group-open:rotate-180" />View Changes
                </summary>
                {groups.conflicts.length > 0 && <ul className={listClass}>{groups.conflicts.map(conflictRow)}</ul>}
                {groups.updates.length > 0 && <><h3 className="font-medium text-member-amber-ink">Modified</h3><ul className={listClass}>{groups.updates.map(updateRow)}</ul></>}
                {groups.creates.length > 0 && <><h3 className="font-medium text-member-sage-ink">Added</h3><ul className={listClass}>{groups.creates.map(createRow)}</ul></>}
                {groups.excludes.length > 0 && <><h3 className="font-medium text-destructive">Removed</h3><ul className={listClass}>{groups.excludes.map(excludeRow)}</ul></>}
                {unchanged > 0 && <><h3 className="font-medium">Unchanged</h3>
                  <ul className={cn(listClass, "text-xs")}>
                    {kept.map(s => <li key={s.id} className="px-3 py-1.5">{shortDate(s.date)} · {s.start}–{s.end} · {assignmentLabel(s.assignment)}</li>)}
                    {preview.plan.preserved.map(s => (
                      <li key={s.key} className="flex items-center gap-1.5 px-3 py-1.5">
                        {shortDate(s.date)} · {s.allDay ? "All day" : `${s.start}–${s.end}`} · {assignmentLabel(s.assignment)}
                        {s.recurring && <Repeat2 className="h-3 w-3" aria-label="Recurring shift" />}
                      </li>
                    ))}
                  </ul>
                </>}
              </details>
              {intent && (
                <section className="space-y-2 border-t border-border pt-3">
                  {intent === "publish" && <p className="text-sm">Publish directly to the calendar without waiting for caregiver approval?</p>}
                  {groups.updates.length > 0 && groupHeader("Modified shifts", groups.updates, "Confirm all changes", "text-member-amber-ink")}
                  {groups.creates.length > 0 && groupHeader("New shifts", groups.creates, "Confirm additions", "text-member-sage-ink")}
                  {groups.excludes.length > 0 && groupHeader("Removed shifts", groups.excludes, "Confirm removals", "text-destructive")}
                </section>
              )}
              {!gateLoading && !gateOpen && <p role="alert">Publishing isn’t available for your account in this family.</p>}
              {owner && scheduleAgreementsEnabled && preview.approvers === null && <p role="alert">Couldn’t verify caregiver connections. Refresh to try again.</p>}
              {canSend && intent !== "publish" && (
                <p className="text-sm text-muted-foreground">
                  {!destinationReady ? "Verify the Babysitter calendar in Schedule Creator before sending."
                    : approvers.length > 1 ? `The calendar updates automatically after all caregivers approve (${approvers.map(memberName).join(", ")}).`
                    : "The calendar updates automatically after approval."}
                </p>
              )}
            </>
          )}
        </div>
        {result && (
          <div className="space-y-1 rounded-md border border-border p-3 text-sm" role="status">
            <p className="font-medium">
              {result.appliedShiftIds.length === 0 && result.needsAttention > 0
                ? `Nothing published: ${result.needsAttention} need attention. Your draft and Undo/Redo history are preserved.`
                : result.needsAttention === 0
                ? `Saved to your family calendar: ${result.applied} applied, ${result.skipped} unchanged.`
                : `Saved with issues: ${result.applied} applied, ${result.needsAttention} need attention.`}
            </p>
            {result.conflicts.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-xs text-destructive">
                {[...new Set(result.conflicts.map((c) => c.reason))].map((r) => <li key={r}>{r}</li>)}
              </ul>
            )}
            {result.appliedShiftIds.length > 0 && !result.draftReconciled && <p className="text-xs">Published shifts are saved. Refresh the schedule to clear their old proposal entries.</p>}
            {result.timesheetReconcile === "pending" && <p className="text-xs">Timesheet update is pending and will retry.</p>}
            <p className="text-xs text-muted-foreground">{googleLabel[result.google.status]}</p>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
          <Button variant="outline" disabled={sending || publishing} onClick={() => intent ? setIntent(null) : onClose()}>
            {result ? "Done" : intent ? "Back" : "Return to builder"}
          </Button>
          {!result && preview && (stale || invalidOriginal || groups?.conflicts.length || preview.approvers === null) ? (
            <Button variant="outline" disabled={loading || sending || publishing} onClick={() => void refresh()}>
              <RefreshCw className="h-4 w-4" />Refresh review
            </Button>
          ) : null}
          {!result && preview && !intent && (
            <div className="flex flex-col items-end gap-1">
              {canSend ? <>
                <Button disabled={blocked || !destinationReady} onClick={() => setIntent("send")}>Send to {recipients} for Approval</Button>
                <Button variant="link" className="h-auto p-1 text-xs text-muted-foreground" disabled={blocked} onClick={() => setIntent("publish")}>Publish without approval</Button>
              </> : <Button disabled={blocked} onClick={() => setIntent("publish")}>Publish Schedule</Button>}
            </div>
          )}
          {!result && intent === "send" && <Button disabled={blocked || !canSend || !destinationReady || !readiness?.ready} onClick={() => void sendForReview()}>
            {sending ? "Sending…" : "Confirm and Send"}
          </Button>}
          {!result && intent === "publish" && <Button disabled={blocked || !readiness?.ready} onClick={() => void publish()}>
            {publishing ? "Publishing…" : "Confirm and Publish"}
          </Button>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
