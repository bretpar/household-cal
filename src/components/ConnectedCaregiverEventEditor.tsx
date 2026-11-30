import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "./ui/dialog";
import { Button } from "./ui/button";
import { EventComposerContent } from "./AddEventDialog";
import { EventDetailsDialog } from "./EventDetailsDialog";
import { emptyFormState } from "./EventForm";
import { getCaregiverEventForm, saveCaregiverCalendarEvent } from "@/lib/caregiver-events.functions";
import { CalendarStoreAdapter, useCalendar, invalidateTimesheetQueries, type EventDraft } from "@/lib/calendar-store";
import { getVerifiedMembership } from "@/lib/auth-guard";
import { buildMemberStyles, type Occurrence } from "@/lib/family-data";
import { workDate } from "@/lib/caregiver-timezone";
import { format } from "date-fns";
import type { ConnectedHouseholdCalendar } from "@/lib/my-families.functions";
import { resolveConnectedCaregiverEvent } from "@/lib/connected-caregiver-event";

export type ConnectedEventEditorState = { date: Date; familyId?: string; occurrence?: Occurrence; proposedStart?: Date };

export function ConnectedCaregiverEventEditor({ userId, state, households, close, refresh }: {
  userId: string; state: ConnectedEventEditorState; households: ConnectedHouseholdCalendar[]; close: () => void; refresh: () => Promise<unknown>;
}) {
  const [familyId, setFamilyId] = useState(state.familyId ?? "");
  const [saveError, setSaveError] = useState<string | null>(null);
  const base = useCalendar();
  const fetch = useServerFn(getCaregiverEventForm);
  const save = useServerFn(saveCaregiverCalendarEvent);
  const qc = useQueryClient();
  const date = state.occurrence?.start ?? state.date;
  const from = new Date(date.getTime() - 2 * 86400000).toISOString(), to = new Date(date.getTime() + 3 * 86400000).toISOString();
  const query = useQuery({ queryKey: ["caregiver-event-form", userId, familyId, from, to], enabled: Boolean(familyId), staleTime: 0, refetchOnMount: "always", queryFn: () => fetch({ data: { family_id: familyId, from, to } }) });
  const [form, setForm] = useState(() => emptyFormState(date, true));
  useEffect(() => {
    if (!query.data) return;
    const timezone = query.data.timezone;
    setForm({ ...emptyFormState(workDate(date, timezone), true), timezone, calendarSourceId: query.data.sources[0]?.id ?? null });
  }, [query.data?.family?.id]);
  if (!familyId) return <Dialog open onOpenChange={open => { if (!open) close(); }}><DialogContent><DialogHeader><DialogTitle>Add event</DialogTitle></DialogHeader><div className="space-y-2">{households.filter(h => h.calendar_editable).map(h => <Button key={h.family_id} variant="outline" className="w-full" onClick={() => setFamilyId(h.family_id)}>{h.name}</Button>)}</div></DialogContent></Dialog>;
  const bundle = query.data;
  if (!bundle || query.isError) return <Dialog open onOpenChange={open => { if (!open) close(); }}><DialogContent><DialogHeader><DialogTitle>Family calendar</DialogTitle></DialogHeader>{query.isError ? <><p role="alert" className="text-destructive">{query.error instanceof Error ? query.error.message : "Could not load this family"}</p><Button variant="outline" onClick={() => void query.refetch()}>Try again</Button></> : <p role="status">Loading…</p>}</DialogContent></Dialog>;
  const styles = buildMemberStyles(bundle.members);
  const memberById = Object.fromEntries(bundle.members.map(m => [m.id, m]));
  const existing = state.occurrence;
  const occurrenceDay = existing && Number.isFinite(existing.start.getTime())
    ? format(existing.event.all_day ? existing.start : workDate(existing.start, bundle.timezone), "yyyy-MM-dd") : undefined;
  const event = existing ? resolveConnectedCaregiverEvent(bundle.events, existing.event, occurrenceDay) : null;
  const occurrence = existing && event ? { ...existing, event: { ...event, read_only: false, work_timezone: bundle.timezone }, start: event.all_day ? existing.start : workDate(existing.start, bundle.timezone), end: event.all_day ? existing.end : workDate(existing.end, bundle.timezone) } : null;
  const mutate = async (draft: EventDraft | null, selected: Occurrence | null, scope: "this" | "future" | "series", deleting = false) => {
    if (getVerifiedMembership()?.userId !== userId) throw new Error("Sign in again");
    setSaveError(null);
    let result;
    try { result = await save({ data: { family_id: familyId,
      event_id: selected ? selected.event.caregiver_event_id ?? selected.event.id : null,
      occurrence_day: selected ? selected.event.caregiver_occurrence_day ?? format(selected.start, "yyyy-MM-dd") : form.date,
      scope: selected?.event.caregiver_single_occurrence ? "this" : scope, input: draft, delete: deleting } });
    } catch (error) { setSaveError(error instanceof Error ? error.message : "Could not save this event"); throw error; }
    invalidateTimesheetQueries(qc);
    await refresh();
    return result;
  };
  const own = bundle.members.find(m => m.id === bundle.caregiverMemberId);
  return <CalendarStoreAdapter value={{ ...base, family: bundle.family, role: "viewer", isOwner: false, canEdit: true, members: bundle.members, memberById,
    memberStyles: styles, styleFor: id => styles[id] ?? base.styleFor(id), sources: bundle.sources, categories: bundle.categories,
    caregiverShiftSettings: { default_member_id: bundle.caregiverMemberId, caregivers: own ? [{ family_member_id: own.id, name: own.name }] : [] },
    addEvent: draft => mutate(draft, null, "this"), updateEvent: (selected, draft, scope) => mutate(draft, selected, scope),
    deleteEvent: async (selected, scope) => { await mutate(null, selected, scope, true); },
    activeOccurrence: occurrence, proposedStart: state.proposedStart ?? null, closeOccurrence: close,
    copyOccurrence: () => {}, categoryAppearanceFor: base.categoryAppearanceFor,
  }}>
    {saveError ? <p role="alert" className="fixed bottom-4 left-4 z-[100] max-w-sm rounded-lg border border-destructive bg-background p-3 text-sm text-destructive">{saveError}</p> : null}
    {existing ? occurrence ? <EventDetailsDialog /> : <Dialog open onOpenChange={open => { if (!open) close(); }}><DialogContent><DialogHeader><DialogTitle>Event unavailable</DialogTitle></DialogHeader><p>This event is no longer available. Refresh the calendar.</p></DialogContent></Dialog> : <Dialog open onOpenChange={open => { if (!open) close(); }}><EventComposerContent title={`Add event · ${bundle.family?.name ?? "Family"}`} description="" state={form} onChange={setForm} calendarSourceId={bundle.sources[0]?.id ?? null} idPrefix="caregiver-event" onClose={close} /></Dialog>}
  </CalendarStoreAdapter>;
}