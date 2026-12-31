import { useGoogleImports } from "@/lib/google/use-google-imports";
import { offlineRequest, dropOfflineStream, connectedShifts, privateShifts } from "@/lib/offline-calendar";
import { useReviewHouseholds } from "@/components/ScheduleNotices";
import {ScheduleCards,SchedulePreferences,useScheduleNotices} from "./ScheduleNotices";
import {actionCount} from "@/lib/schedule-notices";

import { ReviewDrafts } from "@/lib/schedule-review-mobile";
import { WorkHub } from "./CaregiverScheduleReview";
import { CaregiverWork } from "./CaregiverWork";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { MyFamiliesSection } from "@/components/MyFamiliesSection";
import { getConnectedCaregiverCalendar, listMyFamilies, type ConnectedHouseholdCalendar } from "@/lib/my-families.functions";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { filterCaregiverFamilies } from "@/lib/caregiver-family-filter";
import { CancelledError, useQuery } from "@tanstack/react-query";
import { updateCaregiverWorkTimezone } from "@/lib/independent-caregiver.functions";
import { useServerFn } from "@tanstack/react-start";
import { addDays, addMonths, endOfMonth, endOfWeek, format, startOfDay, startOfMonth, startOfWeek } from "date-fns";
import { ChevronLeft, ChevronRight, Menu, Pencil, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { TodayHeader } from "./TodayHeader";
import { QuickLookCalendar, type QuickLookRange } from "./QuickLookCalendar";
import { quickLookRange as warmQuickLookRange } from "@/lib/quick-look";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AgendaView } from "@/components/AgendaView";
import { IndependentCaregiverShell } from "@/components/AppShell";
import { CaregiverSyncStatusIndicator } from "@/components/CaregiverSyncStatusIndicator";
import { MobileMonthView } from "@/components/MobileMonthView";
import { MonthScrollView, type MonthScrollHandle } from "@/components/MonthScrollView";
import { DayStripView } from "@/components/DayStripView";
import { usePhoneCalendarLayout } from "@/hooks/use-mobile";
import { useDefaultCalendarView } from "@/lib/calendar-view-preference";
import { WeekView } from "@/components/WeekView";
import { TimesheetNotificationPreferences } from "./TimesheetNotificationPreferences";
import { ChangePasswordDialog } from "./ChangePasswordDialog";
import { AccountDeletion } from "@/components/AccountDeletion";
import { BuildDiagnostics } from "@/components/BuildDiagnostics";
import { SignOutButton } from "@/components/SignOutButton";
import { CaregiverGoogleSettings } from "./CaregiverGoogleSettings";
import { UnifiedCaregiverTimesheets } from "./UnifiedCaregiverTimesheets";
import { TimesheetsTutorial } from "./TimesheetsTutorial";
import { HelpGuides } from "./HelpGuides";
import { AppBadgeToggle, useNativeReviewBadge, MY_TIMESHEET_ACTIONS_KEY } from "./TimesheetSettings";
import { countMyTimesheetActions } from "@/lib/timesheets.functions";
import { getVerifiedMembership, subscribeVerifiedMembership } from "@/lib/auth-guard";
import { rangeFenceFor, invalidateFencedRanges } from "@/lib/caregiver-range-fence";
import { shouldRedirectToCaregiverOnboarding } from "@/lib/caregiver-onboarding-cache";
import { reportAccessLoss } from "@/lib/access-loss";
import { deleteNativeCalendarScope, type NativeCalendarCacheScope } from "@/lib/native-calendar-cache";
import { nativeCalendarSnapshotId, persistNativeCalendarSlice, restoreNativeCalendarSlice } from "@/lib/native-calendar-slices";
import { useAppResume } from "@/lib/use-app-resume";
import { connectedFamilyColor, saveConnectedFamilyColor } from "@/lib/caregiver-family-colors";
import { ContactScheduleFields, type ContactScheduleDraft } from "./ContactScheduleFields";
import { endAfterStartChange } from "@/lib/event-duration";
import { Checkbox } from "./ui/checkbox";
import { CaregiverCalendarStore } from "@/lib/caregiver-calendar-store";
import { getCaregiverWorkTimezone, getCaregiverWorkspace, saveCaregiverShift, deleteCaregiverShift, saveCaregiverClient, archiveCaregiverClient } from "@/lib/independent-caregiver.functions";
import { clientPaySettings, workEvents, type CaregiverClient, type WorkShift } from "@/lib/independent-caregiver";
import { MEMBER_COLORS, expandOccurrences, styleForColor } from "@/lib/family-data";
import { supabase } from "@/integrations/supabase/client";
import { StartupHeartReveal, StartupWaitScreen } from "@/components/StartupSplash";
import { cn } from "@/lib/utils";
import { workDate, workInput, workInputInstant, workInputInstants, workDateInput, workOffset } from "@/lib/caregiver-timezone";
import { ConnectedCaregiverEventEditor, type ConnectedEventEditorState } from "./ConnectedCaregiverEventEditor";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateTimesheetQueries } from "@/lib/calendar-store";
import { reconcileCaregiverContact } from "@/lib/caregiver-contact-cache";
import type { CaregiverTimesheetSearch } from "@/lib/caregiver-timesheet-links";
import { ActualDateTimeFields } from "./BabysitterTimesheetPresentation";
import { useEditorDraftGuard } from "./EditorDraftGuard";

export type CaregiverTab = "today" | "calendar" | "timesheets" | "settings";
type ShiftForm = { original: WorkShift | null; client_id: string; start: string; end: string; notes: string; startOccurrence?: string | undefined; endOccurrence?: string | undefined; weekdays: string[]; until: string; scope: "only" | "future" };
const recurrenceDays = ["MO", "TU", "WE", "TH", "FR", "SA", "SU"];
const recurrenceDayLabels = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

type PrivateCalendarSnapshot = {
  invited: boolean;
  workspace: { user_id: string; timezone: string; onboarding_finished_at: string | null };
  clients: CaregiverClient[];
  shifts: WorkShift[];
  series: { id: string; weekdays: string[]; until_date: string | null }[];
};

const privateNativeScope = (userId: string, timezone: string): NativeCalendarCacheScope => ({
  userId, familyId: `caregiver-private:${userId}`, role: "caregiver", accessScope: `private-v1:${timezone}`,
});
const connectedNativeScope = (userId: string, signature: string): NativeCalendarCacheScope => ({
  userId, familyId: "caregiver-connected", role: "viewer", accessScope: signature,
});

function privateDisplaySnapshot(result: PrivateCalendarSnapshot): Record<string, unknown> {
  return {
    invited: result.invited,
    workspace: {
      user_id: result.workspace.user_id,
      timezone: result.workspace.timezone,
      onboarding_finished_at: result.workspace.onboarding_finished_at,
    },
    // Calendar presentation only: no contact email, pay schedule or Timesheet rows.
    clients: result.clients.map(c => ({ id: c.id, name: c.name, color: c.color, archived: c.archived })),
    shifts: result.shifts,
    series: result.series,
  };
}

function validPrivateSnapshot(data: Record<string, unknown>, userId: string, timezone: string): boolean {
  const workspace = data["workspace"] as { user_id?: unknown; timezone?: unknown } | undefined;
  return workspace?.user_id === userId && workspace.timezone === timezone &&
    Array.isArray(data["clients"]) && Array.isArray(data["shifts"]) && Array.isArray(data["series"]);
}



/** Wall-clock duration between two "YYYY-MM-DDTHH:mm" values; null when incomplete or not after start. */
function shiftDurationLabel(start: string, end: string): string | null {
  const ms = (v: string) => { const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v); return m ? Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!) : NaN; };
  const minutes = Math.round((ms(end) - ms(start)) / 60000);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  const h = Math.floor(minutes / 60), m = minutes % 60;
  return [h ? `${h} hr` : "", m ? `${m} min` : ""].filter(Boolean).join(" ");
}

export function IndependentCaregiverWorkspace({ tab, timesheetSearch }: { tab: CaregiverTab; timesheetSearch: CaregiverTimesheetSearch }) {
  const queryClient = useQueryClient();
  const navigateWork = useNavigate();
  const [selectedFamily, setSelectedFamily] = useState<string | null>(null);
  const [connectedEditor, setConnectedEditor] = useState<ConnectedEventEditorState | null>(null);
  const load = useServerFn(getCaregiverWorkspace);
  const loadTimezone = useServerFn(getCaregiverWorkTimezone);
  const saveShift = useServerFn(saveCaregiverShift);
  const removeShift = useServerFn(deleteCaregiverShift);
  const saveClient = useServerFn(saveCaregiverClient);
  const archiveClient = useServerFn(archiveCaregiverClient);
  const [selectedAnchor, setAnchor] = useState<Date | null>(null);
  const [visibleMonth, setVisibleMonth] = useState<Date | null>(null);
  const monthScroll = useRef<MonthScrollHandle>(null);
  const { phoneLandscape, isPhoneScreen } = usePhoneCalendarLayout();
  const isMobile = isPhoneScreen;
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => { const id = window.setInterval(() => setClock(Date.now()), 60000); return () => window.clearInterval(id); }, []);
  const [view, setView] = useState<"month" | "week" | "day">("month");
  // Apply the saved default once, unless a manual selection already initialized the view.
  const { defaultView } = useDefaultCalendarView();
  const appliedDefaultView = useRef(false);
  useLayoutEffect(() => {
    if (appliedDefaultView.current || !defaultView) return;
    appliedDefaultView.current = true;
    setView(defaultView);
  }, [defaultView]);
  const selectView = (next: "month" | "week" | "day") => {
    appliedDefaultView.current = true;
    setView(next);
  };
  const mode = phoneLandscape ? "week" : view;
  const [shiftForm, setShiftFormState] = useState<ShiftForm | null>(null);
  const [clientForm, setClientForm] = useState<{ id?: string; name: string; email: string; color: CaregiverClient["color"]; schedule: ContactScheduleDraft; scheduleTouched?: boolean; expectedSchedule?: { frequency: string | null; anchor_date: string | null } } | null>(null);
  const editClient = (c: CaregiverClient) => setClientForm({ id: c.id, name: c.name, email: c.email ?? "", color: c.color, schedule: { frequency: (["weekly", "biweekly", "monthly"].includes(c.timesheet_frequency ?? "") ? c.timesheet_frequency : "") as ContactScheduleDraft["frequency"], anchor_date: c.timesheet_anchor ?? "" }, expectedSchedule: { frequency: c.timesheet_frequency ?? null, anchor_date: c.timesheet_anchor ?? null } });
  const [colorVersion, setColorVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const submission = useRef(false);
  const lastDuration = useRef<number | null>(null);
  const verifiedUser = useRef<string | null>(null);
  const session = useSyncExternalStore(subscribeVerifiedMembership, getVerifiedMembership, () => null);
  // The guard verified this user server-side; confirm the local session still matches (no network).
  // Keyed by userId, and auth changes clear the verified membership, so a switch never reuses it.
  const identity = useQuery({ queryKey: ["caregiver-verified-user", session?.userId], enabled: Boolean(session), staleTime: Infinity, queryFn: async () => {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session || data.session.user.id !== session?.userId) throw new Error("Sign in to view your work calendar");
    return data.session.user.id;
  } });
  const zone = useQuery({ queryKey: ["caregiver-zone", identity.data], queryFn: () => loadTimezone(), staleTime: 5 * 60_000, enabled: Boolean(identity.data) });
  useEffect(() => { if (zone.data) setAnchor(current => current ? workDate(current, zone.data) : workDate(Date.now(), zone.data)); }, [zone.data]);
  const timezone = zone.data;
  // Compare the values Save would use, not redundant occurrence timestamp hints.
  const shiftDraftValues = (form: ShiftForm | null) => {
    if (!form) return null;
    const effectiveTime = (field: "start" | "end") => {
      const selected = field === "start" ? form.startOccurrence : form.endOccurrence;
      const original = field === "start" ? form.original?.start_at : form.original?.end_at;
      try {
        if (timezone) return Date.parse(workInputInstant(form[field], timezone, original, selected));
      } catch { /* Unresolved or invalid inputs must still count as draft changes. */ }
      return { input: form[field], occurrence: selected ?? null };
    };
    return { client_id: form.client_id, start: effectiveTime("start"), end: effectiveTime("end"),
      notes: form.notes, weekdays: form.weekdays, until: form.until, scope: form.scope };
  };
  const shiftDraftGuard = useEditorDraftGuard(shiftDraftValues(shiftForm));
  const setShiftForm = (next: ShiftForm | null) => {
    const values = shiftDraftValues(next);
    if (values) shiftDraftGuard.change(values);
    else shiftDraftGuard.reset(null);
    setShiftFormState(next);
  };
  const beginShift = (initial: ShiftForm) => {
    shiftDraftGuard.reset(shiftDraftValues(initial));
    setShiftFormState(initial);
  };
  const [quickLookRange, setQuickLookRange] = useState<QuickLookRange | null>(null);
  const anchor = selectedAnchor ?? new Date(0);
  const rangeAnchor = tab === "today" && timezone ? workDate(clock, timezone) : tab === "calendar" && mode === "month" && !isMobile ? visibleMonth ?? anchor : anchor;
  // Calendar ranges cover the whole visible grid plus a buffer; one formula keeps prefetched and
  // displayed keys identical so cached months render immediately.
  const calendarRangeFor = (a: Date) => ({ from: addDays(startOfWeek(startOfMonth(a)), -28), to: addDays(endOfWeek(endOfMonth(a)), 29) });
  const rangeFor = (a: Date) => tab === "today"
    ? warmQuickLookRange(a)
    : tab === "calendar" ? calendarRangeFor(a)
    : { from: startOfWeek(startOfMonth(a)), to: addDays(endOfWeek(endOfMonth(a)), 1) };
  let { from, to } = tab === "today" && quickLookRange ? quickLookRange : rangeFor(rangeAnchor);
  const loadConnected = useServerFn(getConnectedCaregiverCalendar);
  const loadFamilies = useServerFn(listMyFamilies);
  const families = useQuery({ queryKey: ["my-families", identity.data], queryFn: () => loadFamilies(), staleTime: 30_000, enabled: Boolean(identity.data) });
  const accessFence = useRef({ user: identity.data, generation: 0, signature: null as string | null, requested: 0, accepted: 0 });
  if (accessFence.current.user !== identity.data) accessFence.current = { user: identity.data, generation: 0, signature: null, requested: 0, accepted: 0 };
  const [fenceGeneration, setFenceGeneration] = useState(0);
  const reviewDrafts = useMemo(() => new ReviewDrafts(), [identity.data, fenceGeneration]);
  const privateNativeVerified = useRef<{ user: string; zone: string; generation: number } | null>(null);
  // Edit/delete/sync fence shared by both range caches and the four-month warm loop.
  const rangeFence = rangeFenceFor(queryClient);
  // Keyed by verified user + range; each household is server-scoped to the caller's own membership.
  const connectedOptions = (r: { from: Date; to: Date }) => ({ queryKey: ["caregiver-connected", identity.data, r.from.toISOString(), r.to.toISOString()] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const fence = accessFence.current;
      const generation = fence.generation;
      const rangeGeneration = rangeFence.current();
      const request = ++fence.requested;
      const member = getVerifiedMembership();
      const saveOffline = member?.userId === fence.user ? offlineRequest(member, "connected") : undefined;
      const result = await rangeFence.run(() => loadConnected({ data: { from: r.from.toISOString(), to: r.to.toISOString() }, signal }));
      // Check before touching the signature: cancelled/older requests cannot roll access back,
      // even when they belong to a different prefetched range.
      if (signal.aborted || fence !== accessFence.current || generation !== fence.generation) throw new CancelledError({ revert: true });
      if (request < fence.accepted && result.permission_signature !== fence.signature) {
        setFenceGeneration(++fence.generation);
        throw new CancelledError({ revert: true });
      }
      fence.accepted = Math.max(fence.accepted, request);
      const changed = (fence.signature !== null && fence.signature !== result.permission_signature)
        || queryClient.getQueriesData<{ permission_signature: string }>({ queryKey: ["caregiver-connected", fence.user] })
          .some(([, cachedRange]) => cachedRange !== undefined && cachedRange.permission_signature !== result.permission_signature);
      const previousSignature = fence.signature;
      fence.signature = result.permission_signature;
      if (changed) {
        dropOfflineStream("connected");
        if (fence.user && previousSignature) void deleteNativeCalendarScope(connectedNativeScope(fence.user, previousSignature));
        setFenceGeneration(++fence.generation);
        throw new CancelledError({ revert: true });
      }
      const output = { ...result, permissionGeneration: generation };
      if (fence.user) {
        const userId = fence.user;
        const signature = result.permission_signature;
        // Only the display projection of server-authorized own shifts is eligible.
        // Never restore connected calendar rows into online queries.
        if (timezone && member === getVerifiedMembership() && rangeFence.current() === rangeGeneration)
          saveOffline?.(r.from, r.to, timezone, signature, () => connectedShifts(result.households));
        void deleteNativeCalendarScope(connectedNativeScope(userId, signature));
      }
      return output;
    }, staleTime: 60_000, gcTime: 5 * 60_000 });
  const workOptions = (r: { from: Date; to: Date }) => ({ queryKey: ["caregiver-work", identity.data, r.from.toISOString(), r.to.toISOString()] as const,
    queryFn: async ({ signal }: { signal: AbortSignal }) => {
      const userId = identity.data;
      const zone = timezone;
      if (!userId || !zone) throw new Error("Caregiver workspace is unavailable");
      const rangeGeneration = rangeFence.current();
      const member = getVerifiedMembership();
      const saveOffline = member?.userId === userId ? offlineRequest(member, "private") : undefined;
      const result = await rangeFence.run(() => load({ data: { from: r.from.toISOString(), to: r.to.toISOString() }, signal }));
      if (!signal.aborted && result.workspace.user_id === userId && result.workspace.timezone === zone &&
          rangeFence.current() === rangeGeneration && member === getVerifiedMembership() && accessFence.current.user === userId)
        saveOffline?.(r.from, r.to, zone, zone, () => privateShifts(userId, result.shifts, result.clients as CaregiverClient[], zone));
      privateNativeVerified.current = { user: userId, zone, generation: rangeGeneration };
      void persistNativeCalendarSlice({
        scope: privateNativeScope(userId, zone),
        snapshotId: nativeCalendarSnapshotId(r.from.toISOString(), r.to.toISOString()),
        data: privateDisplaySnapshot(result as PrivateCalendarSnapshot),
        isCurrent: () => accessFence.current.user === userId && rangeFence.current() === rangeGeneration &&
          queryClient.getQueryData(["caregiver-zone", userId]) === zone && getVerifiedMembership()?.userId === userId,
      });
      return result;
    }, staleTime: 60_000, gcTime: 5 * 60_000 });
  // Reuse a fresh wider Calendar window rather than fetching an overlapping Today window.
  // Both halves must be current, caller-scoped and in the current permission generation.
  if (tab === "today" && identity.data) {
    const now = Date.now();
    const covering = queryClient.getQueryCache().findAll({ queryKey: ["caregiver-connected", identity.data] }).find(query => {
      const [, , cachedFrom, cachedTo] = query.queryKey;
      if (typeof cachedFrom !== "string" || typeof cachedTo !== "string" || cachedFrom > from.toISOString() || cachedTo < to.toISOString()) return false;
      const data = query.state.data as { permission_signature?: string; permissionGeneration?: number } | undefined;
      if (query.state.status !== "success" || query.state.isInvalidated || now - query.state.dataUpdatedAt >= 60_000 || data?.permissionGeneration !== accessFence.current.generation || (accessFence.current.signature !== null && data.permission_signature !== accessFence.current.signature)) return false;
      const work = queryClient.getQueryState(["caregiver-work", identity.data, cachedFrom, cachedTo]);
      return work?.status === "success" && !work.isInvalidated && now - work.dataUpdatedAt < 60_000;
    });
    const cachedFrom = covering?.queryKey[2];
    const cachedTo = covering?.queryKey[3];
    if (typeof cachedFrom === "string" && typeof cachedTo === "string") { from = new Date(cachedFrom); to = new Date(cachedTo); }
  }
  // Rapid month taps: a cached range fetches/renders at once; an uncached one waits briefly so only
  // the month the user stops on is requested. Separate keys mean late responses never fill another month.
  const rangeKey = `${from.toISOString()}|${to.toISOString()}`;
  const cached = Boolean(queryClient.getQueryData(connectedOptions({ from, to }).queryKey) && queryClient.getQueryData(workOptions({ from, to }).queryKey));
  const [settledKey, setSettledKey] = useState(rangeKey);
  useEffect(() => {
    if (cached) { setSettledKey(rangeKey); return; }
    const id = window.setTimeout(() => setSettledKey(rangeKey), 250);
    return () => window.clearTimeout(id);
  }, [rangeKey, cached]);
  const rangeReady = cached || settledKey === rangeKey;
  const sameUser = (previousQuery: { queryKey: readonly unknown[] } | undefined) => previousQuery?.queryKey[1] === identity.data;
  const connected = useQuery({ ...connectedOptions({ from, to }), enabled: Boolean(identity.data && timezone && rangeReady), refetchInterval: 60_000, refetchOnWindowFocus: true,
    placeholderData: (previous, previousQuery) => sameUser(previousQuery) ? previous : undefined });
  const workspaceEnabled = Boolean(identity.data && timezone && selectedAnchor && rangeReady);
  const workspace = useQuery({ ...workOptions({ from, to }), enabled: workspaceEnabled,
    // Keep the scroller/editor mounted while its bounded window advances, but
    // never carry another account's cached rows into the next identity.
    placeholderData: (previous, previousQuery) => sameUser(previousQuery) ? previous : undefined });

  // Persistent slices are stale display accelerators, never setup/authorization evidence.
  // Connected rows additionally wait for this session's fresh range-independent signature.
  useEffect(() => {
    const userId = identity.data;
    const zone = timezone;
    if (!userId || !zone || (tab !== "today" && tab !== "calendar")) return;
    const rangeGeneration = rangeFence.current();
    const accessGeneration = accessFence.current.generation;
    const currentBase = () => accessFence.current.user === userId && rangeFence.current() === rangeGeneration &&
      queryClient.getQueryData(["caregiver-zone", userId]) === zone && getVerifiedMembership()?.userId === userId;
    const verifiedPrivate = privateNativeVerified.current;
    if (rangeGeneration === 0 || (verifiedPrivate?.user === userId && verifiedPrivate.zone === zone && verifiedPrivate.generation === rangeGeneration)) {
      void restoreNativeCalendarSlice({
        queryClient, queryKey: workOptions({ from, to }).queryKey,
        scope: privateNativeScope(userId, zone),
        snapshotId: nativeCalendarSnapshotId(from.toISOString(), to.toISOString()),
        isCurrent: currentBase,
        validate: data => validPrivateSnapshot(data, userId, zone),
      });
    }
    // Connected rows are never restored from disk: a household signature cannot prove
    // current per-date, source and shift-assignment visibility, so they wait for the server.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryClient, identity.data, timezone, tab, rangeKey, fenceGeneration, connected.data?.permission_signature]);

  // Every edit/sync/access invalidation retires the corresponding persistent scope.
  useEffect(() => queryClient.getQueryCache().subscribe(e => {
    if (e.type !== "updated" || e.action.type !== "invalidate") return;
    const userId = identity.data;
    const [root, keyUser] = e.query.queryKey;
    if (!userId || keyUser !== userId) return;
    if (root === "caregiver-work" && timezone) {
      dropOfflineStream("private");
      privateNativeVerified.current = null;
      void deleteNativeCalendarScope(privateNativeScope(userId, timezone));
    }
    if (root === "caregiver-connected" && accessFence.current.signature) {
      const signature = accessFence.current.signature;
      dropOfflineStream("connected");
      accessFence.current.signature = null;
      void deleteNativeCalendarScope(connectedNativeScope(userId, signature));
    }
  }), [queryClient, identity.data, timezone]);

  const householdsSig = families.data?.households.filter(h => h.caregiver && h.role === "viewer").map(h => h.family_id).sort().join(",") ?? null;
  const lastAccess = useRef<{ user: string | undefined; households: string } | null>(null);
  const membershipChanged = householdsSig !== null && lastAccess.current !== null && lastAccess.current.user === identity.data && lastAccess.current.households !== householdsSig;
  // Suppress during the detecting render, not only after the reset effect. Every post-fence
  // range must carry the current generation and the latest server permission signature.
  const fence = accessFence.current;
  const fenced = membershipChanged
    || (fence.signature !== null && connected.data?.permission_signature !== fence.signature)
    || (fence.generation > 0 && !(connected.isSuccess && !connected.isPlaceholderData && connected.data.permissionGeneration === fence.generation));
  const connectedData = fenced ? undefined : connected.data;
  useEffect(() => {
    if (householdsSig === null) return;
    const previous = lastAccess.current;
    if (membershipChanged && previous && identity.data) {
      if (accessFence.current.signature) void deleteNativeCalendarScope(connectedNativeScope(identity.data, accessFence.current.signature));
      dropOfflineStream("connected");
      accessFence.current.signature = null;
      const current = new Set(householdsSig ? householdsSig.split(",") : []);
      for (const familyId of previous.households.split(",")) {
        if (familyId && !current.has(familyId)) reportAccessLoss({ kind: "household", userId: identity.data, familyId });
      }
      setFenceGeneration(++accessFence.current.generation);
    }
    lastAccess.current = { user: identity.data, households: householdsSig };
  }, [householdsSig, membershipChanged, identity.data]);
  useEffect(() => {
    if (!identity.data || accessFence.current.generation === 0) return;
    const key = ["caregiver-connected", identity.data];
    const currentFence = accessFence.current;
    rangeFence.bump();
    void queryClient.cancelQueries({ queryKey: key }).then(() => {
      if (currentFence === accessFence.current && currentFence.generation === fenceGeneration) return queryClient.resetQueries({ queryKey: key });
      return undefined;
    });
  }, [fenceGeneration, identity.data, queryClient]);
  // The displayed range is "loaded" only when both its own queries succeeded (not placeholders).
  // Private shifts never wait on connected households: a connected failure shows private shifts only.
  const connectedReady = !fenced && connected.isSuccess && !connected.isPlaceholderData;
  const privateReady = workspace.isSuccess && !workspace.isPlaceholderData;
  // Only private shifts gate the range: a pending, retrying, fenced or failed connected feed
  // (or a failed family list) must never hide the caregiver's own shifts.
  const rangeLoading = !privateReady;
  const connectedLoading = privateReady && !connectedReady && !connected.isError && !families.isError;
  // After the displayed range loads (Today's window first), warm the rolling four Calendar months
  // (current, previous, next two) one month at a time; fresh entries are skipped by prefetchQuery.
  useEffect(() => {
    if ((tab !== "calendar" && tab !== "today") || rangeLoading || !connectedReady || !identity.data) return;
    let stopped = false;
    const startGen = rangeFence.current();
    void (async () => {
      for (const step of [0, -1, 1, 2]) {
        if (stopped || rangeFence.current() !== startGen) return;
        const r = calendarRangeFor(addMonths(rangeAnchor, step));
        const userId = identity.data;
        const zone = timezone;
        const signature = accessFence.current.signature;
        if (!userId || !zone || !signature) return;
        const accessGeneration = accessFence.current.generation;
        const currentBase = () => !stopped && accessFence.current.user === userId && rangeFence.current() === startGen &&
          accessFence.current.generation === accessGeneration && accessFence.current.signature === signature &&
          queryClient.getQueryData(["caregiver-zone", userId]) === zone && getVerifiedMembership()?.userId === userId;
        const verifiedPrivate = privateNativeVerified.current;
        const privateAllowed = startGen === 0 || (verifiedPrivate?.user === userId && verifiedPrivate.zone === zone && verifiedPrivate.generation === startGen);
        await Promise.all([
          privateAllowed ? restoreNativeCalendarSlice({
            queryClient, queryKey: workOptions(r).queryKey, scope: privateNativeScope(userId, zone),
            snapshotId: nativeCalendarSnapshotId(r.from.toISOString(), r.to.toISOString()),
            isCurrent: currentBase, validate: data => validPrivateSnapshot(data, userId, zone),
          }) : Promise.resolve(null),
        ]);
        if (!currentBase()) return;
        await Promise.all([queryClient.prefetchQuery(connectedOptions(r)), queryClient.prefetchQuery(workOptions(r))]);
      }
    })();
    return () => { stopped = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, rangeKey, rangeLoading, connectedReady, identity.data]);
  const clients = (workspace.data?.clients ?? []) as CaregiverClient[];
  const shifts = workspace.data?.shifts ?? [];
  const quickLookShiftIds = useMemo(() => new Set((workspace.data?.shifts ?? []).filter(s => !s.deleted_at).map(s => s.id)), [workspace.data?.shifts]);
  const activeClients = clients.filter(c => !c.archived);
  const openShift = (shift: WorkShift) => { if (!timezone) return; const series = workspace.data?.series.find(s => s.id === shift.series_id); beginShift({ original: shift, client_id: shift.client_id,
    start: workInput(shift.start_at, timezone), end: workInput(shift.end_at, timezone), notes: shift.notes ?? "", weekdays: series?.weekdays ?? [], until: series?.until_date ?? "", scope: "only" }); };
  const newShift = (start?: Date, end?: Date) => {
    if (!timezone) return;
    const a = workDate(start ?? Date.now(), timezone);
    if (!end) a.setHours(9, 0, 0, 0);
    const b = workDate(end ?? a.getTime() + 4 * 3600000, timezone);
    beginShift({ original: null, client_id: activeClients[0]?.id ?? "", start: workDateInput(a),
      end: workDateInput(b), notes: "", weekdays: [], until: "", scope: "only",
      startOccurrence: new Date(a.getTime()).toISOString(), endOccurrence: new Date(b.getTime()).toISOString() });
  };
  const run = async (action: () => Promise<unknown>, message: string, close?: () => void) => {
    if (submission.current) return;
    submission.current = true; setBusy(true);
    try {
      await action(); close?.(); toast.success(message, { duration: 2000 });
      try { await invalidateFencedRanges(queryClient, rangeFence, ["caregiver-work", identity.data], { throwOnError: true }); }
      catch { toast.error("Saved, but the calendar could not refresh. Reload before making another edit."); }
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not save your changes"); }
    finally { submission.current = false; setBusy(false); }
  };
  const households = (families.data?.households.filter(h => h.caregiver && h.role === "viewer") ?? []).map(h =>
    connectedData?.households.find(c => c.family_id === h.family_id) ?? { family_id: h.family_id, name: h.name, timezone: timezone ?? "UTC", events: [], members: [], member_count: 0, timesheets_active: false, calendar_editable: false });
  const events = filterCaregiverFamilies([...workEvents(shifts, clients, timezone), ...households.flatMap(h => h.events.map(e => ({ ...e, category_id: `household:${h.family_id}`, source_color: null, source_icon: null, source_name: h.name })))], selectedFamily);
  // While the displayed range is still loading, show no rows from another range: dots, pills and
  // agenda rows appear together once that range's own authorized data arrives.
  const safeTodayPlaceholder = tab === "today" && !fenced && connected.isPlaceholderData && !connected.isError && !families.isError && connectedData?.permission_signature === fence.signature;
  // Quick Look's warm-window extension may retain same-user private rows and same-fence
  // connected rows. Standard Calendar still never displays another range's placeholders.
  const shownEvents = rangeLoading && !(tab === "today" && workspace.data) ? [] : connectedReady || safeTodayPlaceholder ? events : filterCaregiverFamilies(workEvents(shifts, clients, timezone), selectedFamily);
  const refreshConnected = async () => { invalidateTimesheetQueries(queryClient); await invalidateFencedRanges(queryClient, rangeFence, ["caregiver-connected"]); };
  const loadActions = useServerFn(countMyTimesheetActions);
  const allowedReviews = useReviewHouseholds();
  const reviewFamilies = households.filter(h => allowedReviews.includes(h.family_id));
  const scheduleAgreementsEnabled = !fenced && !families.isError && identity.data === session?.userId && reviewFamilies.length > 0;
  const scheduleNotices = useScheduleNotices("caregiver",
    !fenced && !families.isError && identity.data === session?.userId ? households.map(h => h.family_id) : [],
  );
  const actions = useQuery({ queryKey: [...MY_TIMESHEET_ACTIONS_KEY, identity.data, households.map(h => h.family_id).sort().join(":")], enabled: Boolean(identity.data),
    queryFn: async () => {
      const scope = getVerifiedMembership();
      if (!scope || scope.userId !== identity.data) throw new Error("stale session");
      const results = await Promise.all(households.map(h => loadActions({ data: { family_id: h.family_id } })));
      if (getVerifiedMembership() !== scope) throw new Error("stale session");
      return results.reduce((total, result) => total + result.count, 0);
    }, staleTime: 30_000, refetchInterval: 60_000, refetchIntervalInBackground: false, refetchOnWindowFocus: true });
  const badgeScope = identity.data === session?.userId && !!identity.data && !fenced && !families.isError && !connected.isError;
  useNativeReviewBadge((actions.data ?? 0) + actionCount(scheduleNotices),
    badgeScope && (households.some(h => h.timesheets_active) || scheduleAgreementsEnabled),
    badgeScope ? "workspace" : undefined);
  // Resume rejects pending inactive month prefetches before refetching, so they cannot restore obsolete events.
  const refreshCalendar = async () => {
    if (navigator.onLine === false) return;
    void families.refetch();
    void actions.refetch();
    rangeFence.bump();
    const keys = [["caregiver-connected", identity.data], ["caregiver-work", identity.data]];
    await Promise.all(keys.map(queryKey => queryClient.cancelQueries({ queryKey })));
    await Promise.all(keys.map(queryKey => queryClient.invalidateQueries({ queryKey })));
  };
  useAppResume(() => { void refreshCalendar(); }, 30_000);
  useGoogleImports(session && session.userId === identity.data ? session : null,
    families.isError ? [] : households.map(h => h.family_id), true, async reason => {
      if (reason === "online") return refreshCalendar();
      invalidateTimesheetQueries(queryClient);
      await invalidateFencedRanges(queryClient, rangeFence, ["caregiver-connected", identity.data], { throwOnError: true });
    });

  const changeStart = (start: string, occurrence?: string) => {
    if (!shiftForm || !timezone) return;
    let next = { ...shiftForm, start, startOccurrence: occurrence };
    try {
      const oldStart = workInputInstant(shiftForm.start, timezone, shiftForm.original?.start_at, shiftForm.startOccurrence);
      const oldEnd = workInputInstant(shiftForm.end, timezone, shiftForm.original?.end_at, shiftForm.endOccurrence);
      if (Date.parse(oldEnd) > Date.parse(oldStart)) lastDuration.current = Date.parse(oldEnd) - Date.parse(oldStart);
    } catch { /* A repeated-hour choice may still be pending. */ }
    try {
      const newStart = workInputInstant(start, timezone, shiftForm.original?.start_at, occurrence);
      const end = lastDuration.current ? endAfterStartChange(newStart, new Date(Date.parse(newStart) + lastDuration.current).toISOString(), newStart) : null;
      if (end) next = { ...next, end: workInput(end, timezone), endOccurrence: end };
    } catch { /* Keep invalid/ambiguous wall inputs editable until explicitly resolved. */ }
    setShiftForm(next);
  };
  const today = startOfDay(timezone ? workDate(clock, timezone) : new Date(0));
  // Log Hours: today's finished shifts the caregiver can be paid for; Timesheets still enforce editability.
  const logHours = (() => {
    if (tab !== "today" || !timezone || rangeLoading) return [];
    const dayStart = workInputInstant(`${format(today, "yyyy-MM-dd")}T00:00`, timezone);
    const items: { key: string; end: number; name: string; label: string; search: CaregiverTimesheetSearch }[] = [];
    const span = (a: string | Date, b: string | Date, tz: string) => `${format(workDate(a, tz), "h:mm a")} – ${format(workDate(b, tz), "h:mm a")}`;
    for (const sh of shifts) {
      const end = Date.parse(sh.end_at); const client = clients.find(c => c.id === sh.client_id);
      if (sh.deleted_at || !client || client.archived || !clientPaySettings(client) || end > clock || end < Date.parse(dayStart)) continue;
      if (selectedFamily && selectedFamily !== client.id) continue;
      items.push({ key: sh.id, end, name: client.name, label: span(sh.start_at, sh.end_at, timezone),
        search: { client_id: client.id, log_shift: sh.id, log_date: format(workDate(sh.start_at, timezone), "yyyy-MM-dd") } });
    }
    if (connectedReady) for (const h of households) {
      if (!h.timesheets_active || (selectedFamily && selectedFamily !== `household:${h.family_id}`)) continue;
      const from = new Date(Date.parse(dayStart) - 86400000);
      for (const o of expandOccurrences(h.events.filter(e => e.is_my_shift && !e.all_day), from, new Date(clock))) {
        const end = o.end.getTime();
        if (end > clock || end < Date.parse(dayStart)) continue;
        const eventId = o.event.caregiver_event_id ?? o.event.id;
        items.push({ key: `${h.family_id}:${o.key}`, end, name: h.name, label: span(o.start, o.end, h.timezone),
          search: { family_id: h.family_id, log_shift: eventId, log_date: format(workDate(o.start, h.timezone), "yyyy-MM-dd") } });
      }
    }
    return items.sort((a, b) => b.end - a.end);
  })();
  const calendarStep = (direction: 1 | -1) => {
    const days = phoneLandscape ? 5 : mode === "week" && !isMobile ? 7 : 3;
    const next = mode === "month" ? addMonths(visibleMonth ?? anchor, direction) : addDays(anchor, direction * (mode === "week" ? days : 1));
    if (mode === "month" && !isMobile) { setVisibleMonth(next); monthScroll.current?.scrollToMonth(next); }
    else { setAnchor(next); setVisibleMonth(null); }
  };
  const goToday = () => { setAnchor(today); setVisibleMonth(null); if (mode === "month" && !isMobile) monthScroll.current?.scrollToMonth(today); };
  const repeatedTimeControl = (field: "start" | "end") => {
    if (!shiftForm || !timezone) return null;
    const candidates = workInputInstants(shiftForm[field], timezone);
    if (candidates.length < 2) return null;
    const selection = field === "start" ? shiftForm.startOccurrence : shiftForm.endOccurrence;
    const original = field === "start" ? shiftForm.original?.start_at : shiftForm.original?.end_at;
    const preserved = original && workInput(original, timezone) === shiftForm[field]
      ? candidates.find(candidate => Date.parse(candidate) === Math.floor(Date.parse(original) / 60000) * 60000)
      : undefined;
    return <Select value={selection ?? preserved ?? ""} onValueChange={occurrence => field === "start" ? changeStart(shiftForm.start, occurrence) : setShiftForm({ ...shiftForm, endOccurrence: occurrence })}>
      <SelectTrigger aria-label={`${field === "start" ? "Start" : "End"} repeated time occurrence`}><SelectValue placeholder="Choose repeated time occurrence" /></SelectTrigger>
      <SelectContent>{candidates.map((candidate, index) => <SelectItem key={candidate} value={candidate}>{index === 0 ? "First" : "Second"} occurrence · UTC{workOffset(candidate, timezone)}</SelectItem>)}</SelectContent>
    </Select>;
  };
  if (shouldRedirectToCaregiverOnboarding({ ...workspace, enabled: workspaceEnabled })) return <Navigate to="/caregiver/onboarding" replace />;
  // Setup state decides the destination: keep the startup screen until known.
  // Once this user's setup is verified, the shell stays mounted across tabs/reloads.
  if (workspace.data && identity.data) verifiedUser.current = identity.data;
  if (identity.data && verifiedUser.current && verifiedUser.current !== identity.data) verifiedUser.current = null;
  const shellReady = Boolean(session && identity.data && session.userId === identity.data && verifiedUser.current === identity.data);
  if (!shellReady && !workspace.isError && !identity.isError && !zone.isError) return <StartupWaitScreen />;
  const canAddConnectedEvent = households.some(h => h.calendar_editable);
  const familyFilter = <Select value={selectedFamily ?? "all"} onValueChange={family => setSelectedFamily(family === "all" ? null : family)}><SelectTrigger aria-label="Calendar family" className="w-full shrink-0 sm:w-64"><SelectValue placeholder="All Families" /></SelectTrigger><SelectContent><SelectItem value="all">All Families</SelectItem>{households.map(h => <SelectItem key={h.family_id} value={`household:${h.family_id}`}>{h.name}</SelectItem>)}{clients.map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select>;
  const todayFilter = <Popover><PopoverTrigger asChild><Button variant="outline" className={cn("relative size-11 shrink-0 rounded-full p-0", selectedFamily && "border-primary bg-accent text-primary")} aria-label={selectedFamily ? "Calendar family filter — active" : "Calendar family filter"}><SlidersHorizontal aria-hidden />{selectedFamily && <span aria-hidden className="absolute right-1.5 top-1.5 size-2 rounded-full bg-primary" />}</Button></PopoverTrigger><PopoverContent align="end" className="w-auto max-w-[calc(100vw-2rem)] rounded-2xl p-3">{familyFilter}</PopoverContent></Popover>;
  const calendarViewControls = <div role="group" aria-label="Calendar view" className="flex gap-1">{(["month", "week", "day"] as const).map(v => <Button key={v} variant={view === v ? "secondary" : "ghost"} size="sm" onClick={() => { if (visibleMonth) setAnchor(visibleMonth); setVisibleMonth(null); selectView(v); }}>{v === "week" && isMobile ? "3 Day" : `${v[0]?.toUpperCase()}${v.slice(1)}`}</Button>)}</div>;
  const timesheetPanel = tab === "timesheets" && identity.data && timezone ? <UnifiedCaregiverTimesheets key={`${identity.data}:${timesheetSearch.family_id ?? ""}:${timesheetSearch.period ?? ""}:${timesheetSearch.client_id ?? ""}:${timesheetSearch.log_shift ?? ""}:${timesheetSearch.log_date ?? ""}`} search={timesheetSearch} userId={identity.data} clients={clients} households={households} timezone={timezone} onSetupSchedule={id => { const c = clients.find(x => x.id === id); if (c) editClient(c); }} onAddShift={workspace.data && !busy ? () => newShift() : undefined} /> : null;
  return <IndependentCaregiverShell workEnabled={scheduleAgreementsEnabled} fitViewport={tab === "calendar"} compactMobileLandscape={tab === "calendar" && phoneLandscape} pendingReview={actions.data ?? 0} scheduleCount={actionCount(scheduleNotices)} syncControl={identity.data ? <CaregiverSyncStatusIndicator userId={identity.data} /> : null}>
    <StartupHeartReveal loading={false} failed={workspace.isError || identity.isError || zone.isError} />
    <div className={cn("space-y-3", tab === "calendar" && "calendar-page-layout flex min-h-0 flex-1 flex-col gap-2 space-y-0 md:h-[calc(100dvh-9rem)] md:gap-3")}>
        {tab !== "today" && !(tab === "timesheets" && scheduleAgreementsEnabled) && (
          <header
            className={cn(
              "shrink-0 flex-wrap items-center justify-between gap-3",
              tab === "calendar"
                ? cn("calendar-desktop-chrome hidden", !isMobile && "md:flex")
                : "flex",
            )}
          >
            <div>
              <h1 className="flex items-center gap-1 text-2xl font-bold sm:text-3xl">
                {tab === "calendar" ? (
                  "My work calendar"
                ) : tab === "timesheets" ? (
                  <>
                    Timesheets
                    <TimesheetsTutorial
                      audience={
                        households.length && clients.some((c) => !c.archived)
                          ? "both"
                          : households.length
                            ? "connected"
                            : "independent"
                      }
                    />
                  </>
                ) : (
                  "My settings"
                )}
              </h1>
            </div>
            {tab !== "settings" && tab !== "timesheets" && (
              <div className="flex flex-wrap gap-2">
                {canAddConnectedEvent && (
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => setConnectedEditor({ date: today })}
                  >
                    <Plus className="size-4" />
                    Add event
                  </Button>
                )}
                <Button disabled={busy || !workspace.data} onClick={() => newShift()}>
                  <Plus className="size-4" />
                  Add shift
                </Button>
              </div>
            )}
          </header>
        )}
      {(connected.isError || families.isError) && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">Could not load connected family calendars.<Button variant="outline" size="sm" onClick={() => { void families.refetch(); void connected.refetch(); }}>Try again</Button></div>}
      {identity.isError || workspace.isError || zone.isError ? <div role="alert" className="space-y-3"><p className="text-destructive">Could not load your private work calendar.</p><Button variant="outline" onClick={() => { void identity.refetch(); void zone.refetch(); void workspace.refetch(); }}>Try again</Button></div> : !workspace.data || !identity.data || !timezone ? <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><span className="size-2 animate-pulse rounded-full bg-primary motion-reduce:animate-none" />Loading…</p> : <CaregiverCalendarStore reviewHouseholds={scheduleAgreementsEnabled ? allowedReviews : []} key={colorVersion} loading={rangeLoading} loadError={workspace.isError} userId={identity.data} clients={clients} shifts={shifts} timezone={timezone} openShift={openShift} connected={connectedData?.households ?? []} selectedCategory={selectedFamily} setSelectedCategory={setSelectedFamily} visibleEvents={shownEvents}
        refreshConnected={refreshConnected} openConnected={(occurrence, proposedStart) => setConnectedEditor({ date: occurrence.start, familyId: occurrence.event.family_id, occurrence, ...(proposedStart ? { proposedStart } : {}) })}
        moveShift={async (shift, draft) => {
          await saveShift({ data: { id: shift.id, version: shift.version, client_id: shift.client_id, start_at: draft.start_at, end_at: draft.end_at, notes: shift.notes } });
          await invalidateFencedRanges(queryClient, rangeFence, ["caregiver-work", identity.data]);
        }}>
      {tab === "today" ? <TodayHeader date={today}
        filter={todayFilter}
        quickLook={<QuickLookCalendar today={today} filter={todayFilter} onRangeChange={setQuickLookRange} connectedUnavailable={connected.isError || families.isError} caregiverShiftIds={quickLookShiftIds} />}
        action={<Button className="h-11 min-w-0 w-full rounded-full px-3 font-bold" disabled={busy || !workspace.data} onClick={() => newShift()}><Plus aria-hidden />Add shift</Button>}
        extraAction={canAddConnectedEvent ? <Button variant="outline" className="h-11 rounded-full" disabled={busy} onClick={() => setConnectedEditor({ date: today })}><Plus aria-hidden />Add event</Button> : null} /> : null}
        {tab === "calendar" ? <div className={cn("calendar-desktop-chrome hidden shrink-0", !isMobile && "md:block")}>{familyFilter}</div> : null}
        {tab === "calendar" && <>
          <div className={cn("calendar-landscape-toolbar h-8 shrink-0 grid-cols-[2rem_2rem_minmax(0,1fr)_2rem_auto_auto_2rem] items-center gap-1", phoneLandscape ? "grid" : "hidden")}>
            <DropdownMenu><DropdownMenuTrigger asChild><Button size="icon" variant="ghost" className="size-8 rounded-full" aria-label="Open navigation menu"><Menu className="size-4" /></Button></DropdownMenuTrigger><DropdownMenuContent align="start">
              <DropdownMenuItem asChild><Link to="/caregiver/today">Today</Link></DropdownMenuItem><DropdownMenuItem asChild><Link to="/caregiver/calendar">Calendar</Link></DropdownMenuItem><DropdownMenuItem asChild><Link to="/caregiver/timesheets">{scheduleAgreementsEnabled ? "Work" : "Timesheets"}</Link></DropdownMenuItem><DropdownMenuItem asChild><Link to="/caregiver/settings">Settings</Link></DropdownMenuItem>
            </DropdownMenuContent></DropdownMenu>
            <Button size="icon" variant="ghost" className="size-8 rounded-full" aria-label="Previous period" onClick={() => calendarStep(-1)}><ChevronLeft className="size-4" /></Button>
            <h1 className="min-w-0 truncate text-sm font-bold">{format(mode === "month" ? visibleMonth ?? anchor : anchor, mode !== "month" ? "MMM d, yyyy" : "MMMM yyyy")}</h1>
            <Button size="icon" variant="ghost" className="size-8 rounded-full" aria-label="Next period" onClick={() => calendarStep(1)}><ChevronRight className="size-4" /></Button>
            <Button variant="ghost" size="sm" className="h-8 rounded-full px-2 text-xs" onClick={goToday}>Today</Button>
            <span className="inline-flex">{canAddConnectedEvent && <Button size="icon" variant="outline" className="size-8 rounded-full" aria-label="Add event" disabled={busy} onClick={() => setConnectedEditor({ date: today })}><Plus className="size-4" /></Button>}</span>
            <Button size="icon" className="size-8 rounded-full" aria-label="Add shift" disabled={busy || !workspace.data} onClick={() => newShift()}><Plus className="size-4" /></Button>
          </div>
          <div className={cn("calendar-mobile-toolbar shrink-0 items-center gap-1", isMobile ? (phoneLandscape ? "hidden" : "flex") : "flex md:hidden")}>
            <Button size="icon" variant="ghost" className="size-9 shrink-0 rounded-full" aria-label="Previous period" onClick={() => calendarStep(-1)}><ChevronLeft className="size-5" /></Button>
            <h1 className="min-w-0 flex-1 truncate text-center text-sm font-bold">{format(mode === "month" ? visibleMonth ?? anchor : anchor, mode !== "month" ? "MMM d, yyyy" : "MMMM yyyy")}</h1>
            <Button size="icon" variant="ghost" className="size-9 shrink-0 rounded-full" aria-label="Next period" onClick={() => calendarStep(1)}><ChevronRight className="size-5" /></Button>
            <Button variant="ghost" size="sm" className="shrink-0 rounded-full px-2 text-xs" onClick={goToday}>Today</Button>
            {canAddConnectedEvent && <Button size="icon" variant="outline" className="size-9 shrink-0 rounded-full" aria-label="Add event" title="Add event" disabled={busy} onClick={() => setConnectedEditor({ date: today })}><Plus className="size-4" /></Button>}
            <Button size="icon" className="size-9 shrink-0 rounded-full" aria-label="Add shift" title="Add shift" disabled={busy || !workspace.data} onClick={() => newShift()}><Plus className="size-4" /></Button>
          </div>
          <div className={cn("calendar-mobile-view-controls shrink-0 items-center gap-2", isMobile ? (phoneLandscape ? "hidden" : "flex") : "flex md:hidden")}>
            <div className="min-w-0 flex-1">{familyFilter}</div>
            <div className="shrink-0">{calendarViewControls}</div>
          </div>
        </>}
        {tab === "today" && <>
          {scheduleAgreementsEnabled && <ScheduleCards
            rows={scheduleNotices.filter(n => !selectedFamily || selectedFamily === `household:${n.familyId}`)}
            role="caregiver" families={households}
          />}
          <p role="status" className="h-4 truncate text-xs leading-4 text-muted-foreground">{rangeLoading || connectedLoading ? "Loading events…" : workspace.isFetching || connected.isFetching ? "Updating…" : null}</p>
          <AgendaView anchor={today} events={shownEvents} selectedMembers={[]} days={3} loading={rangeLoading && !workspace.isError} connectedLoading={connectedLoading && !workspace.isError} loadError={workspace.isError} />
          {logHours.length > 0 && <section aria-label="Log hours" className="space-y-2">
            <h2 className="text-sm font-semibold">Finished shifts</h2>
            <ul className="divide-y divide-border-soft overflow-hidden rounded-2xl border border-border-soft bg-card">{logHours.map(item => <li key={item.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 px-3 py-2">
              <div className="min-w-0"><p className="truncate text-sm font-medium">{item.name}</p><p className="text-xs text-muted-foreground">{item.label}</p></div>
              <Button asChild size="sm" variant="outline" className="shrink-0 rounded-full"><Link to="/caregiver/timesheets" search={item.search}>Log Hours</Link></Button>
            </li>)}</ul>
          </section>}
        </>}
        {tab === "calendar" && <div className={cn("calendar-desktop-chrome hidden flex-wrap items-center justify-between gap-2", !isMobile && "md:flex")}>
          <div className="flex min-w-0 items-center gap-1 sm:gap-2"><Button size="icon" variant="ghost" aria-label="Previous period" onClick={() => calendarStep(-1)}><ChevronLeft className="size-4" /></Button><h2 className="min-w-0 truncate text-base font-bold sm:text-lg">{format(tab === "calendar" && mode === "month" ? visibleMonth ?? anchor : anchor, tab === "calendar" && mode !== "month" ? "MMM d, yyyy" : "MMMM yyyy")}</h2><Button size="icon" variant="ghost" aria-label="Next period" onClick={() => calendarStep(1)}><ChevronRight className="size-4" /></Button><Button variant="outline" size="sm" onClick={goToday}>Today</Button></div>
          {calendarViewControls}
        </div>}
        {tab === "calendar" && <>
          <div className={cn("calendar-desktop-chrome hidden flex-wrap gap-3", !isMobile && "md:flex")}>{activeClients.map(c => <span key={c.id} className="flex items-center gap-1.5 text-xs"><span className={cn("size-2 rounded-full", styleForColor(c.color).dot)} />{c.name}</span>)}</div>
          <div className="calendar-period-surface flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-border-soft bg-surface">
            {mode === "month" ? isMobile
              ? <MobileMonthView selectedDay={anchor} events={shownEvents} selectedMembers={[]} onSelectDay={setAnchor} onNavigate={calendarStep} onCreateAt={day => newShift(day)} weekStartsOn={1} loading={rangeLoading && !workspace.isError} connectedLoading={connectedLoading && !workspace.isError} loadError={workspace.isError} />
              : <MonthScrollView ref={monthScroll} anchor={anchor} events={shownEvents} selectedMembers={[]} onVisibleMonthChange={setVisibleMonth} onSwipeMonth={calendarStep} onSelectDay={day => { setAnchor(day); setVisibleMonth(null); selectView("day"); }} onCreateAt={day => newShift(day)} />
              : isMobile ? <DayStripView key={mode} anchor={anchor} onAnchorChange={setAnchor} visibleDays={phoneLandscape ? 5 : mode === "week" ? 3 : 1} events={shownEvents} selectedMembers={[]} onCreateRange={(start, end) => newShift(start, end)} isBlocked={() => Boolean(shiftForm)} />
              : <WeekView anchor={mode === "week" ? startOfWeek(anchor, { weekStartsOn: 1 }) : anchor} events={shownEvents} selectedMembers={[]} days={mode === "day" ? 1 : 7} bare fill onCreateRange={(start, end) => newShift(start, end)} />}
          </div>
        </>}
        {connectedEditor && <ConnectedCaregiverEventEditor userId={identity.data} state={connectedEditor} households={households} close={() => setConnectedEditor(null)} refresh={refreshConnected} />}
            {tab === "timesheets" &&
              (scheduleAgreementsEnabled ? (
                <WorkHub
                  key={JSON.stringify(timesheetSearch)}
                  initial={
                    timesheetSearch.notice !== undefined
                      ? "schedule"
                      : Object.keys(timesheetSearch).length
                        ? "timesheets"
                        : "home"
                  }
                  onBack={() => {
                    if (Object.keys(timesheetSearch).length)
                      void navigateWork({ to: "/caregiver/timesheets", search: {}, replace: true });
                  }}
                  scheduleCount={actionCount(scheduleNotices)}
                  timesheetCount={actions.data ?? 0}
                  guides={
                    <HelpGuides
                      variant="tile"
                      audience={
                        households.length && clients.some((c) => !c.archived)
                          ? "both"
                          : households.length
                            ? "connected"
                            : "independent"
                      }
                      timesheets={households.length > 0}
                      calendarEditable={canAddConnectedEvent}
                    />
                  }
                  schedule={
                    fenced || families.isError ? (
                      <p>Checking family access…</p>
                    ) : (
                      <CaregiverWork
                        notice={timesheetSearch.notice}
                        key={identity.data + ":" + fenceGeneration}
                        user={identity.data}
                        households={reviewFamilies}
                        drafts={reviewDrafts}
                        refreshCalendar={refreshConnected}
                      />
                    )
                  }
                  timesheets={
                    <>
                      <TimesheetsTutorial
                        audience={
                          households.length && clients.some((c) => !c.archived)
                            ? "both"
                            : households.length
                              ? "connected"
                              : "independent"
                        }
                      />
                      {timesheetPanel}
                    </>
                  }
                />
              ) : (
                timesheetPanel
              ))}
        {tab === "settings" && <div className="max-w-2xl space-y-6">
          <MyFamiliesSection context="private" privateContacts={{ clients, busy, onAdd: () => setClientForm({ name: "", email: "", color: MEMBER_COLORS[clients.length % MEMBER_COLORS.length] ?? "sky", schedule: { frequency: "", anchor_date: "" } }), onEdit: editClient, onArchive: c => void run(() => archiveClient({ data: { id: c.id, archived: !c.archived } }), c.archived ? "Family restored" : "Family archived") }} />
          {households.map((h, index) => <fieldset key={h.family_id} className="space-y-2"><legend className="text-sm font-semibold">{h.name} · Calendar color</legend><div className="flex flex-wrap gap-2">{MEMBER_COLORS.map(color => <Button key={color} size="icon" variant="outline" aria-label={`${h.name}: ${color}`} aria-pressed={connectedFamilyColor(identity.data, h.family_id, index) === color} onClick={() => {
            try { saveConnectedFamilyColor(identity.data, h.family_id, color); setColorVersion(v => v + 1); } catch { toast.error("Could not save calendar color"); }
          }} className="size-8 rounded-full"><span className={cn("size-5 rounded-full", styleForColor(color).dot)} /></Button>)}</div></fieldset>)}
          <section className="space-y-3" aria-label="Help & Guides">
            <h2 className="text-lg font-bold">Help & Guides</h2>
            <HelpGuides audience={households.length && clients.some(c => !c.archived) ? "both" : households.length ? "connected" : "independent"} timesheets={households.length > 0} calendarEditable={canAddConnectedEvent} />
          </section>
          <section className="space-y-3" aria-label="Timesheet Settings">
            <h2 className="text-lg font-bold">Timesheets</h2>
            <AppBadgeToggle />
            {households.map(h => <TimesheetNotificationPreferences key={`${identity.data}:${h.family_id}`} role="caregiver" familyId={h.family_id} familyName={h.name} />)}
          </section>
          {scheduleAgreementsEnabled && reviewFamilies.map(h=><SchedulePreferences key={identity.data+h.family_id} familyId={h.family_id} name={h.name}/>)}
          <CaregiverGoogleSettings userId={identity.data} />
          <section className="space-y-3 border-t border-border-soft pt-5"><h2 className="text-lg font-bold">Account</h2><WorkTimezoneSetting value={workspace.data.workspace.timezone} /><ChangePasswordDialog /><SignOutButton /><AccountDeletion /><BuildDiagnostics /></section>
        </div>}
      </CaregiverCalendarStore>}
    </div>
    <Dialog open={Boolean(shiftForm)} onOpenChange={open => { if (!open) shiftDraftGuard.requestClose(() => setShiftForm(null), busy); }}><DialogContent mobileViewportSafe onEditorClose={() => shiftDraftGuard.requestClose(() => setShiftForm(null), busy)} className="min-w-0 max-h-[85dvh] overflow-y-auto sm:max-w-md"><DialogHeader className="shrink-0"><DialogTitle>{shiftForm?.original ? "Edit work shift" : "New work shift"}</DialogTitle><DialogDescription>{shiftForm?.original ? "Update this family’s scheduled shift." : "Schedule work for one family."}</DialogDescription></DialogHeader>
      {shiftForm && <form className="w-full min-w-0 shrink-0 space-y-4" onSubmit={e => { e.preventDefault(); void run(() => {
        if (!timezone) throw new Error("Your work time zone is not available.");
        const start_at = workInputInstant(shiftForm.start, timezone, shiftForm.original?.start_at, shiftForm.startOccurrence);
        const end_at = workInputInstant(shiftForm.end, timezone, shiftForm.original?.end_at, shiftForm.endOccurrence);
        if (Date.parse(end_at) <= Date.parse(start_at)) throw new Error("End must be after start. Check the repeated time occurrences.");
        return saveShift({ data: { ...(shiftForm.original ? { id: shiftForm.original.id, version: shiftForm.original.version } : {}), client_id: shiftForm.client_id, start_at, end_at, notes: shiftForm.notes,
          weekdays: shiftForm.weekdays as ("MO" | "TU" | "WE" | "TH" | "FR" | "SA" | "SU")[], until_date: shiftForm.until || null, scope: shiftForm.scope } });
      }, "Shift saved", () => setShiftForm(null)); }}>
        <div className="space-y-1"><Label>Family</Label><Select value={shiftForm.client_id} onValueChange={client_id => setShiftForm({ ...shiftForm, client_id })}><SelectTrigger><SelectValue placeholder="Choose family" /></SelectTrigger><SelectContent>{clients.filter(c => !c.archived || c.id === shiftForm.original?.client_id).map(c => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select></div>
        {!activeClients.length && <p className="text-sm text-muted-foreground">Add an active family contact in Settings before scheduling.</p>}
        {shiftForm.original?.series_id && <div className="space-y-1"><Label>Apply changes to</Label><Select value={shiftForm.scope} onValueChange={scope => setShiftForm({ ...shiftForm, scope: scope as "only" | "future" })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="only">This shift only</SelectItem><SelectItem value="future">This and future shifts</SelectItem></SelectContent></Select></div>}
        <div className="min-w-0 space-y-1"><ActualDateTimeFields id="work-start" label="Start" value={shiftForm.start} onChange={changeStart} />{repeatedTimeControl("start")}</div>
        <div className="min-w-0 space-y-1"><ActualDateTimeFields id="work-end" label="End" value={shiftForm.end} onChange={end => setShiftForm({ ...shiftForm, end, endOccurrence: undefined })} />{repeatedTimeControl("end")}{shiftDurationLabel(shiftForm.start, shiftForm.end) && <p className="text-xs text-muted-foreground">Duration: {shiftDurationLabel(shiftForm.start, shiftForm.end)}</p>}</div>
        {(!shiftForm.original?.series_id || shiftForm.scope === "future") && <div className="space-y-3"><Label>Repeats</Label><Select value={shiftForm.weekdays.length ? "weekly" : "none"} onValueChange={repeat => setShiftForm({ ...shiftForm, weekdays: repeat === "weekly" ? [recurrenceDays[(new Date(`${shiftForm.start.slice(0, 10)}T12:00:00Z`).getUTCDay() + 6) % 7] ?? "MO"] : [] })}><SelectTrigger><SelectValue /></SelectTrigger><SelectContent><SelectItem value="none">Single shift</SelectItem><SelectItem value="weekly">Weekly</SelectItem></SelectContent></Select>
          {shiftForm.weekdays.length > 0 && <><fieldset className="flex flex-wrap gap-3"><legend className="mb-2 text-sm">Weekdays</legend>{recurrenceDays.map((day, i) => <label key={day} className="flex items-center gap-1 text-sm"><Checkbox checked={shiftForm.weekdays.includes(day)} onCheckedChange={checked => setShiftForm({ ...shiftForm, weekdays: checked ? [...shiftForm.weekdays, day] : shiftForm.weekdays.length > 1 ? shiftForm.weekdays.filter(d => d !== day) : shiftForm.weekdays })} />{recurrenceDayLabels[i]}</label>)}</fieldset><Label htmlFor="work-until">Repeat end date (optional)</Label><Input id="work-until" type="date" min={shiftForm.start.slice(0, 10)} value={shiftForm.until} onChange={e => setShiftForm({ ...shiftForm, until: e.target.value })} /><p className="text-xs text-muted-foreground">Weekly · {recurrenceDays.filter(d => shiftForm.weekdays.includes(d)).map(d => recurrenceDayLabels[recurrenceDays.indexOf(d)]).join(" / ")} · {shiftForm.until ? `until ${shiftForm.until}` : "no end date"}</p></>}
        </div>}
        <div className="space-y-1"><Label htmlFor="work-notes">Notes</Label><Textarea id="work-notes" value={shiftForm.notes} onChange={e => setShiftForm({ ...shiftForm, notes: e.target.value })} /></div>
        <div className="flex flex-wrap justify-between gap-2">{shiftForm.original ? <Button variant="ghost" type="button" disabled={busy} className="text-destructive" onClick={() => {
          const original = shiftForm.original;
          if (original && window.confirm(shiftForm.scope === "future" && original.series_id ? "Delete this and future scheduled shifts? Individual exceptions and saved actual hours are preserved." : "Delete this work shift?")) void run(() => removeShift({ data: { id: original.id, version: original.version, scope: shiftForm.scope } }), "Shift deleted", () => setShiftForm(null));
        }}><Trash2 className="size-4" />Delete shift</Button> : <span />}<Button disabled={busy || !shiftForm.client_id} type="submit">{busy ? "Saving…" : "Save shift"}</Button></div>
      </form>}
      {shiftDraftGuard.confirmation}
    </DialogContent></Dialog>
    <Dialog open={Boolean(clientForm)} onOpenChange={open => { if (!open && !busy) setClientForm(null); }}><DialogContent className="sm:max-w-md"><DialogHeader><DialogTitle>{clientForm?.id ? "Edit family contact" : "Add family contact"}</DialogTitle><DialogDescription>Private to your caregiver account.</DialogDescription></DialogHeader>
      {clientForm && <form className="space-y-4" onSubmit={e => { e.preventDefault(); void run(async () => {
        const scope = getVerifiedMembership();
        if (!scope || scope.userId !== identity.data) throw new Error("Sign in before saving a family contact");
        const { schedule, scheduleTouched, expectedSchedule, ...contact } = clientForm;
        const nextSchedule = schedule.frequency ? { frequency: schedule.frequency, anchor_date: schedule.frequency === "monthly" ? null : schedule.anchor_date || null } : null;
        // Only an explicit schedule change (or a new contact) sends schedule fields.
        let saved;
        try {
          saved = await saveClient({ data: { ...contact, ...(scheduleTouched || !contact.id ? { schedule: nextSchedule, expectedSchedule } : {}) } });
        } catch (error) {
          // Schedule conflict: refetch the persisted contact so reopening shows the newer schedule; never retry or overwrite.
          if (contact.id && error instanceof Error && error.message.includes("schedule changed elsewhere") && getVerifiedMembership() === scope) {
            await Promise.all([
              invalidateFencedRanges(queryClient, rangeFence, ["caregiver-work", scope.userId]),
              queryClient.invalidateQueries({ queryKey: ["caregiver-timesheet", scope.userId, contact.id] }),
            ]);
          }
          throw error;
        }
        await reconcileCaregiverContact(queryClient, scope.userId, saved, () => getVerifiedMembership() === scope);
      }, "Family saved", () => setClientForm(null)); }}>
        <div className="space-y-1"><Label htmlFor="client-name">Family name</Label><Input id="client-name" className="h-12 scroll-my-32 text-base md:text-base" required maxLength={160} value={clientForm.name} onChange={e => setClientForm({ ...clientForm, name: e.target.value })} /></div>
        <div className="space-y-1"><Label htmlFor="client-email">Contact email (optional)</Label><Input id="client-email" aria-describedby="client-email-help" className="h-12 scroll-my-32 text-base md:text-base" type="email" value={clientForm.email} onChange={e => setClientForm({ ...clientForm, email: e.target.value })} /><p id="client-email-help" className="text-xs text-muted-foreground">Used only to prefill timesheet email drafts. It doesn't create an account or send an invitation.</p></div>
        <fieldset className="space-y-2"><legend className="text-sm font-medium">Calendar color</legend><div className="flex flex-wrap gap-2">{MEMBER_COLORS.map(color => <Button key={color} type="button" size="icon" variant="outline" aria-label={color} aria-pressed={clientForm.color === color} onClick={() => setClientForm({ ...clientForm, color })} className={cn("size-11 rounded-full", clientForm.color === color && "ring-2 ring-ring")}><span className={cn("size-5 rounded-full", styleForColor(color).dot)} /></Button>)}</div></fieldset>
        <ContactScheduleFields value={clientForm.schedule} onChange={schedule => setClientForm({ ...clientForm, schedule, scheduleTouched: true })} timezone={timezone ?? "UTC"} disabled={busy} editingExisting={Boolean(clientForm.id)} />
        <Button type="submit" disabled={busy} className="w-full">{busy ? "Saving…" : "Save family"}</Button>
      </form>}
    </DialogContent></Dialog>
  </IndependentCaregiverShell>;
}

function WorkTimezoneSetting({ value }: { value: string }) {
  const qc = useQueryClient();
  const save = useServerFn(updateCaregiverWorkTimezone);
  const [busy, setBusy] = useState(false);
  const zones = (() => { try { const all = Intl.supportedValuesOf("timeZone"); return all.includes(value) ? all : [value, ...all]; } catch { return [value]; } })();
  return <div className="space-y-1.5">
    <Label htmlFor="work-timezone">Work time zone</Label>
    <Select value={value} disabled={busy} onValueChange={async tz => {
      setBusy(true);
      try { await save({ data: { timezone: tz } }); await qc.invalidateQueries(); toast.success("Time zone updated"); }
      catch (e) { toast.error(e instanceof Error ? e.message : "Could not save your time zone"); }
      finally { setBusy(false); }
    }}>
      <SelectTrigger id="work-timezone" className="w-full max-w-sm"><SelectValue /></SelectTrigger>
      <SelectContent className="max-h-72">{zones.map(z => <SelectItem key={z} value={z}>{z.replace(/_/g, " ")}</SelectItem>)}</SelectContent>
    </Select>
    <p className="text-xs text-muted-foreground">Used for your own families. Connected family calendars and time cards always use that family's time zone.</p>
  </div>;
}
