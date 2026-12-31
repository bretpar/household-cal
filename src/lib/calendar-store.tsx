import { useReviewHouseholds } from "@/lib/use-review-households";
import { getVerifiedMembership, subscribeVerifiedMembership } from "@/lib/auth-guard";
import { isCacheableRole, readEventCache, writeEventCache, type EventCacheScope } from "@/lib/event-cache";
import { deleteNativeCalendarScope, type NativeCalendarCacheScope } from "@/lib/native-calendar-cache";
import { nativeCalendarSnapshotId, persistNativeCalendarSlice, restoreNativeCalendarSlice } from "@/lib/native-calendar-slices";
import { useAppResume } from "@/lib/use-app-resume";
import { withTimeout } from "@/lib/with-timeout";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";

import {
  createEvent,
  deleteEventFn,
  getFamilyBundle,
  updateEventFn,
} from "@/lib/calendar.functions";
import { refreshHouseholdCalendar } from "@/lib/google.functions";
import type { EventInput, FamilyBundle, RecurrenceScope } from "@/lib/calendar-ops";
import { clipboardFromOccurrence, type EventClipboard } from "@/lib/event-clipboard";
import {
  appearanceForEvent,
  babysitterAppearance,
  eventMatchesCategory,
  resolvedCategoryId,
  UNCATEGORIZED_FILTER,
  type CategoryAppearance,
  type CategoryRef,
  type CategorySelection,
  type EventCategory,
} from "@/lib/event-categories";
import {
  buildMemberStyles,
  dayKey,
  FALLBACK_MEMBER_STYLE,
  type CalendarEvent,
  type CalendarSource,
  type Family,
  type FamilyActivity,
  type FamilyMember,
  type MemberId,
  type MemberStyle,
  type Occurrence,
  isCoverage,
} from "./family-data";

export type { RecurrenceScope };

/** What the add/edit forms produce. The household and default calendar are resolved server-side. */
export type EventDraft = Omit<EventInput, "calendar_source_id"> & {
  calendar_source_id?: string | null;
};

/**
 * Outcome of an authoritative household save. `google_sync` reports whether the
 * outbound Google push finished ("synced"), is still running ("pending"), had
 * nothing to mirror ("unlinked") or genuinely failed ("failed") — the household
 * save itself is complete either way.
 */
export interface EventSaveResult {
  event_id: string;
  google_sync: "synced" | "pending" | "unlinked" | "failed";
}



interface CalendarStore {
  /** Explicit selected-family shift choices in the unified caregiver editor. */
  caregiverShiftSettings?: { default_member_id: string | null; caregivers: { family_member_id: string; name: string; caregiver_payment_type?: string | null }[] };
  /** Independent work calendars only; household behavior remains device-local. */
  workTimeZone?: string;
  loading: boolean;
  /** first load failed and no events were ever loaded (not the same as "no events") */
  loadError: boolean;
  family: Family | null;
  /** the signed-in user's role in the current household */
  role: Family["role"] | null;
  canEdit: boolean;
  isOwner: boolean;

  members: FamilyMember[];
  memberById: Record<MemberId, FamilyMember | undefined>;
  memberStyles: Record<MemberId, MemberStyle>;
  styleFor: (id: MemberId) => MemberStyle;
  /** Optional per-event household size for the "All" badge when members span several households. */
  memberTotalFor?: (ids: MemberId[]) => number;
  reviewHouseholds?: readonly string[];
  hiddenBadgeIds?: ReadonlySet<MemberId>;
  sources: CalendarSource[];
  activities: FamilyActivity[];
  events: CalendarEvent[];
  /** events narrowed by the active category filter (coverage layers always kept) */
  visibleEvents: CalendarEvent[];
  /** household categories, sorted; Uncategorized is not a row */
  categories: EventCategory[];
  /** category label + colour classes for an event's category_id (null = Uncategorized) */
  categoryAppearanceFor: (ref: CategoryRef) => CategoryAppearance;
  /** effective household category id for an event (legacy/stale-safe); null = Uncategorized */
  resolvedCategoryIdFor: (ref: CategoryRef) => string | null;

  /** Resolves once the household save is authoritative; Google may still be syncing. */
  addEvent: (draft: EventDraft) => Promise<EventSaveResult>;
  updateEvent: (
    occurrence: Occurrence,
    draft: EventDraft,
    scope: RecurrenceScope,
  ) => Promise<EventSaveResult>;

  deleteEvent: (occurrence: Occurrence, scope: RecurrenceScope) => Promise<void>;

  selectedMembers: MemberId[];
  toggleMember: (id: MemberId) => void;
  clearMembers: () => void;

  /** null = all categories; UNCATEGORIZED_FILTER = events without a category */
  selectedCategory: CategorySelection;
  setSelectedCategory: (value: CategorySelection) => void;

  /** copied event held in memory only (cleared on refresh) */
  copiedEvent: EventClipboard | null;
  copyOccurrence: (occurrence: Occurrence) => void;
  clearCopiedEvent: () => void;
  /** day the user chose to paste onto; drives the prefilled add-event dialog */
  pasteDate: Date | null;
  startPaste: (day: Date) => void;
  cancelPaste: () => void;

  activeOccurrence: Occurrence | null;
  /** proposed new start from a touch drag, prefilled into the edit form (never saved automatically) */
  proposedStart: Date | null;
  openOccurrence: (occurrence: Occurrence, options?: { proposedStart?: Date }) => void;
  closeOccurrence: () => void;

  /** Views report the dates on screen so only that window of events is fetched. */
  setVisibleRange: (from: Date, to: Date) => void;

  /** set while events shown are the saved copy from a previous visit (ms timestamp) */
  cachedAt: number | null;
  /** a background refresh is running while events are already on screen */
  refreshing: boolean;
  /** a refresh failed while earlier events are still on screen */
  refreshFailed: boolean;
  /** newly reached dates are loading while the previous window stays on screen */
  loadingRange: boolean;
}

const dayKeyOf = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Initial window matches the Today dashboard: today ±2 days (end exclusive +3). */
export function todayWindow(today = new Date()) {
  return {
    from: dayKeyOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 2)),
    to: dayKeyOf(new Date(today.getFullYear(), today.getMonth(), today.getDate() + 3)),
  };
}
const defaultRange = () => todayWindow();

/** Days of coverage added around a newly required window. */
const WINDOW_PAD = 7;
/** Prefetch the next window once visible dates come this close to the edge. */
const EDGE_DAYS = 2;
/** Shared with the caregiver workspace: fresh for 60s, inactive windows kept 5 min. */
const BUNDLE_FRESH_MS = 60_000;
const BUNDLE_GC_MS = 5 * 60_000;
/** Cache misses wait this long so only the date the user stops on is fetched. */
const MISS_DEBOUNCE_MS = 250;
/** Rolling month coverage around the displayed month: previous, current, next two. */
const WARM_MONTH_STEPS = [0, -1, 1, 2] as const;
/** Month window wide enough to cover any month grid plus the miss padding. */
const monthWindow = (anchor: Date, step: number) => ({
  from: dayKeyOf(new Date(anchor.getFullYear(), anchor.getMonth() + step, 1 - 14)),
  to: dayKeyOf(new Date(anchor.getFullYear(), anchor.getMonth() + step + 1, 14)),
});
const addDaysLocal = (d: Date, n: number) =>
  new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const parseKey = (key: string) => {
  const [y = 0, m = 1, d = 1] = key.split("-").map(Number);
  return new Date(y, m - 1, d);
};

function currentScope(): EventCacheScope | null {
  const m = getVerifiedMembership();
  return m ? { userId: m.userId, familyId: m.family_id, role: m.role } : null;
}
const sameScope = (a: EventCacheScope | null, b: EventCacheScope | null) =>
  !!a && !!b && a.userId === b.userId && a.familyId === b.familyId && a.role === b.role;

const ownerNativeScope = (scope: EventCacheScope): NativeCalendarCacheScope | null => isCacheableRole(scope.role)
  ? { ...scope, accessScope: "household-v1" }
  : null;

function ownerDisplaySnapshot(bundle: FamilyBundle): Record<string, unknown> {
  return {
    family: bundle.family,
    members: bundle.members.map(member => ({
      id: member.id, family_id: member.family_id, name: member.name, initial: member.initial,
      color: member.color, role: member.role, access: member.access, active: member.active,
      sort_order: member.sort_order, removed_at: member.removed_at ?? null,
    })),
    sources: bundle.sources,
    events: bundle.events,
    activities: bundle.activities,
    categories: bundle.categories,
  };
}

function validOwnerSnapshot(data: Record<string, unknown>, scope: EventCacheScope): boolean {
  const family = data["family"] as { id?: unknown; role?: unknown } | null;
  return family?.id === scope.familyId && family.role === scope.role &&
    ["members", "sources", "events", "activities", "categories"].every(key => Array.isArray(data[key]));
}

const CalendarContext = createContext<CalendarStore | null>(null);

/** Reuse calendar rendering with an isolated personal store, never household queries. */
export function CalendarStoreAdapter({ value, children }: { value: CalendarStore; children: ReactNode }) {
  return <CalendarContext.Provider value={value}>{children}</CalendarContext.Provider>;
}

export const FAMILY_BUNDLE_KEY = ["family-bundle"] as const;
const TIMESHEET_QUERY_ROOTS = [
  "my-timesheet",
  "timesheet-my-actions",
  "timesheet-pending-count",
  "household-timesheets",
  "owner-managed-sheet",
] as const;

/** Refreshes mounted Timesheet views after shift-affecting changes (event edits, Google pulls). */
export function invalidateTimesheetQueries(queryClient: QueryClient): void {
  for (const key of TIMESHEET_QUERY_ROOTS) void queryClient.invalidateQueries({ queryKey: [key] });
}

export function CalendarProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const fetchBundle = useServerFn(getFamilyBundle);
  const create = useServerFn(createEvent);
  const update = useServerFn(updateEventFn);
  const remove = useServerFn(deleteEventFn);
  const refreshGoogle = useServerFn(refreshHouseholdCalendar);

  const [selectedMembers, setSelectedMembers] = useState<MemberId[]>([]);
  const [selectedCategory, setSelectedCategory] = useState<CategorySelection>(null);
  const [active, setActive] = useState<{
    occurrence: Occurrence;
    proposedStart: Date | null;
  } | null>(null);
  const [copiedEvent, setCopiedEvent] = useState<EventClipboard | null>(null);
  const [pasteDate, setPasteDate] = useState<Date | null>(null);
  const [range, setRange] = useState(defaultRange);

  // Views report their visible dates. The query window only changes when the
  // visible dates leave the loaded coverage; the new window is padded and
  // prefetched near the edge so day-by-day navigation never blanks events.
  // Each window is still its own query entry, so wrong dates never show.
  const prefetchRef = useRef<(r: { from: string; to: string }) => void>(() => {});
  const scopeKeyRef = useRef("none");
  // Bumped on every bundle invalidation (edit, delete, Google sync, resume);
  // a fetch that started before the bump can never become reusable data.
  const genRef = useRef(0);
  // Generation zero is covered by the guard's online membership check. Later
  // generations need a fresh bundle before native data can be restored again.
  const nativeVerifiedGenRef = useRef(0);
  useEffect(
    () =>
      queryClient.getQueryCache().subscribe((e) => {
        if (
          e.type === "updated" &&
          e.action.type === "invalidate" &&
          e.query.queryKey[0] === FAMILY_BUNDLE_KEY[0]
        ) {
          genRef.current += 1;
          const invalidatedScope = currentScope();
          if (invalidatedScope) {
            const nativeScope = ownerNativeScope(invalidatedScope);
            if (nativeScope) void deleteNativeCalendarScope(nativeScope);
          }
        }
      }),
    [queryClient],
  );
  // Same-scope, fresh (not invalidated) loaded window that covers the dates.
  const findCovering = useCallback(
    (next: { from: string; to: string }) => {
      const hits = queryClient.getQueryCache().findAll({
        queryKey: [...FAMILY_BUNDLE_KEY, scopeKeyRef.current],
      });
      const hit = hits.find((q) => {
        const [, , from, to] = q.queryKey as [string, string, string, string];
        return (
          q.state.status === "success" &&
          !q.state.isInvalidated &&
          q.state.dataUpdatedAt > 0 &&
          from <= next.from &&
          to >= next.to
        );
      });
      if (!hit) return null;
      const [, , from, to] = hit.queryKey as [string, string, string, string];
      return { from, to };
    },
    [queryClient],
  );
  const missTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (missTimer.current) clearTimeout(missTimer.current); }, []);
  const setVisibleRange = useCallback((from: Date, to: Date) => {
    const next = { from: dayKeyOf(from), to: dayKeyOf(to) };
    const padded = {
      from: dayKeyOf(addDaysLocal(from, -WINDOW_PAD)),
      to: dayKeyOf(addDaysLocal(to, WINDOW_PAD)),
    };
    if (missTimer.current) { clearTimeout(missTimer.current); missTimer.current = null; }
    setRange((prev) => {
      // Today reports the exact initial window. It is not edge navigation and
      // must not kick off an overlapping padded request during startup.
      if (next.from === prev.from && next.to === prev.to) return prev;
      if (!(next.from >= prev.from && next.to <= prev.to)) {
        // The exact Today window stays unpadded so its persisted cache applies.
        // Adopt an already-fetched window (a prefetched month, or Calendar's
        // range when returning to Today) so overlapping views share one entry.
        const covering = findCovering(next);
        if (covering) return covering;
        const t = todayWindow();
        if (t.from === next.from && t.to === next.to) return next;
        // Cache miss: settle briefly so rapid navigation requests only the
        // final destination; the previous window stays on screen meanwhile.
        missTimer.current = setTimeout(() => {
          missTimer.current = null;
          setRange((cur) => (next.from >= cur.from && next.to <= cur.to ? cur : findCovering(next) ?? padded));
        }, MISS_DEBOUNCE_MS);
        return prev;
      }
      const nearEdge =
        next.from < dayKeyOf(addDaysLocal(parseKey(prev.from), EDGE_DAYS)) ||
        next.to > dayKeyOf(addDaysLocal(parseKey(prev.to), -EDGE_DAYS));
      if (nearEdge && !findCovering(padded)) queueMicrotask(() => prefetchRef.current(padded));
      return prev;
    });
  }, [findCovering]);

  // Query identity is bound to the verified user + household + role, so a
  // different account or permission level can never share a cache entry.
  // Re-render when verification (re)establishes or clears the membership so
  // fetching resumes/stops reactively; the snapshot itself stays a verified value.
  useSyncExternalStore(subscribeVerifiedMembership, getVerifiedMembership, () => null);
  const scope = currentScope();
  const scopeKey = scope ? `${scope.userId}:${scope.familyId}:${scope.role ?? ""}` : "none";
  scopeKeyRef.current = scopeKey;

  // Only the Today window is persisted; the saved copy paints instantly and is
  // marked stale (updatedAt 0) so the server refresh always runs right away.
  // Read lazily when the query entry is created (never memoized across
  // clears), so cleanup on sign-out/switch can't be undone by stale state.
  const isTodayWindow = (() => {
    const t = todayWindow();
    return t.from === range.from && t.to === range.to;
  })();
  const cachedRef = useRef<{ key: string; savedAt: number } | null>(null);
  const queryKey = [...FAMILY_BUNDLE_KEY, scopeKey, range.from, range.to] as const;
  const queryKeyStr = queryKey.join("|");

  // Bounded so a request stalled by iOS suspension can't hold the startup
  // screen forever; one retry, then the existing error/retry UI shows.
  const fetchWindow = async (win: { from: string; to: string }) => {
    const startScope = currentScope();
    const startGen = genRef.current;
    const result = await withTimeout(fetchBundle({ data: win }), 20_000, "Calendar");
    // A late response for a different account/household/role is discarded
    // so it can never populate (or be saved under) another calendar.
    if (!sameScope(startScope, currentScope()) || result.family?.id !== startScope?.familyId) {
      throw new Error("Calendar scope changed");
    }
    // Started before an edit/sync invalidation: outdated, never reusable.
    if (startGen !== genRef.current) {
      throw new Error("Calendar data outdated");
    }
    nativeVerifiedGenRef.current = startGen;
    const today = todayWindow();
    if (
      today.from === win.from &&
      today.to === win.to &&
      (result.family?.role ?? null) === startScope?.role
    ) {
      writeEventCache(startScope!, win, result);
    }
    const nativeScope = startScope ? ownerNativeScope(startScope) : null;
    if (nativeScope) {
      void persistNativeCalendarSlice({
        scope: nativeScope,
        snapshotId: nativeCalendarSnapshotId(win.from, win.to),
        data: ownerDisplaySnapshot(result),
        isCurrent: () => startGen === genRef.current && sameScope(startScope, currentScope()),
      });
    }
    return result;
  };
  prefetchRef.current = (win) => {
    if (!scope) return;
    void queryClient.prefetchQuery({
      queryKey: [...FAMILY_BUNDLE_KEY, scopeKey, win.from, win.to],
      queryFn: () => fetchWindow(win),
      staleTime: BUNDLE_FRESH_MS,
      gcTime: BUNDLE_GC_MS,
    });
  };

  const bundle = useQuery({
    queryKey,
    enabled: !!scope,
    queryFn: () => fetchWindow(range),
    initialData: () => {
      if (!isTodayWindow || !scope) return undefined;
      const hit = readEventCache(scope, range, dayKeyOf(new Date()));
      cachedRef.current = hit ? { key: queryKeyStr, savedAt: hit.savedAt } : null;
      return hit?.bundle;
    },
    initialDataUpdatedAt: () => (cachedRef.current?.key === queryKeyStr ? 0 : undefined),
    // While a new date window loads, keep the previous window's events on
    // screen — but only for the same verified user/household/role, so another
    // account's or permission level's events can never appear.
    placeholderData: (prev, prevQuery) =>
      prevQuery && prevQuery.queryKey[1] === scopeKey && prev?.family?.id === scope?.familyId
        ? prev
        : undefined,
    retry: 1,
    // Same freshness/retention as the caregiver workspace; stale data stays on
    // screen while it refreshes silently, and invalidations refetch at once.
    staleTime: BUNDLE_FRESH_MS,
    gcTime: BUNDLE_GC_MS,
    // Active-session freshness: while the app is open and visible, revalidate
    // the bounded window every 2 minutes so rescheduled shifts and newly
    // permitted activities appear without a manual refresh or sign-out. One
    // bounded-window request per interval; paused while the tab is hidden
    // (foreground/resume invalidation covers the return).
    refetchInterval: 2 * 60 * 1000,
    refetchIntervalInBackground: false,
  });
  const cached = cachedRef.current?.key === queryKeyStr ? cachedRef.current : null;

  // Native snapshots are display accelerators only: the guard has verified this
  // user/household/role online, and updatedAt=1 forces an immediate quiet refresh.
  useEffect(() => {
    const nativeScope = scope ? ownerNativeScope(scope) : null;
    if (!nativeScope || !scope) return;
    let active = true;
    const startGen = genRef.current;
    if (!/^\/(today|calendar)(\/|$)/.test(window.location.pathname) ||
      (startGen > 0 && nativeVerifiedGenRef.current !== startGen)) return () => { active = false; };
    void restoreNativeCalendarSlice({
      queryClient, queryKey, scope: nativeScope,
      snapshotId: nativeCalendarSnapshotId(range.from, range.to),
      isCurrent: () => active && startGen === genRef.current && sameScope(scope, currentScope()),
      validate: data => validOwnerSnapshot(data, scope),
    }).then(savedAt => {
      if (savedAt !== null && active) cachedRef.current = { key: queryKeyStr, savedAt };
    });
    return () => { active = false; };
  }, [queryClient, queryKeyStr, scopeKey]);

  // Rolling four-month coverage: once the displayed window (Today ±2 days
  // first) has real data, warm the current month, then previous and next two,
  // one request at a time. Covered or still-fresh months are skipped, and each
  // fetch goes through fetchWindow's scope/invalidation fences.
  const warmReady = bundle.isSuccess && !bundle.isPlaceholderData && !!scope;
  useEffect(() => {
    if (!warmReady) return;
    const startScope = scopeKey;
    const startGen = genRef.current;
    const from = parseKey(range.from);
    const to = parseKey(range.to);
    const anchor = new Date((from.getTime() + to.getTime()) / 2);
    let stopped = false;
    void (async () => {
      for (const step of WARM_MONTH_STEPS) {
        if (stopped || scopeKeyRef.current !== startScope || genRef.current !== startGen) return;
        const win = monthWindow(anchor, step);
        if (findCovering(win)) continue;
        const key = [...FAMILY_BUNDLE_KEY, startScope, win.from, win.to];
        const verifiedScope = currentScope();
        const nativeScope = verifiedScope && scopeKey === `${verifiedScope.userId}:${verifiedScope.familyId}:${verifiedScope.role ?? ""}`
          ? ownerNativeScope(verifiedScope)
          : null;
        if (nativeScope && verifiedScope && /^\/(today|calendar)(\/|$)/.test(window.location.pathname) &&
          (startGen === 0 || nativeVerifiedGenRef.current === startGen)) {
          await restoreNativeCalendarSlice({
            queryClient, queryKey: key, scope: nativeScope,
            snapshotId: nativeCalendarSnapshotId(win.from, win.to),
            isCurrent: () => !stopped && scopeKeyRef.current === startScope && genRef.current === startGen && sameScope(verifiedScope, currentScope()),
            validate: data => validOwnerSnapshot(data, verifiedScope),
          });
        }
        const state = queryClient.getQueryState(key);
        if (state?.status === "success" && !state.isInvalidated && Date.now() - state.dataUpdatedAt < BUNDLE_FRESH_MS) continue;
        try {
          await queryClient.prefetchQuery({ queryKey: key, queryFn: () => fetchWindow(win), staleTime: BUNDLE_FRESH_MS, gcTime: BUNDLE_GC_MS });
        } catch {
          return;
        }
      }
    })();
    return () => { stopped = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [warmReady, scopeKey, range.from, range.to]);

  // App-open freshness: pull Google changes in the background (never blocking
  // render) and refetch the bundle only when something was actually imported.
  const openSyncRan = useRef(false);
  useEffect(() => {
    if (openSyncRan.current || !bundle.data?.family) return;
    openSyncRan.current = true;
    void refreshGoogle()
      .then((result) => {
        if (result && (("applied" in result && (result.applied ?? 0) > 0) || result.skipped === "google_disconnected")) {
          queryClient.invalidateQueries({ queryKey: FAMILY_BUNDLE_KEY });
          invalidateTimesheetQueries(queryClient);
        }
      })
      .catch(() => {
        // A failed pull may already have committed earlier event changes.
        void queryClient.invalidateQueries({ queryKey: FAMILY_BUNDLE_KEY });
        invalidateTimesheetQueries(queryClient);
      });
  }, [bundle.data?.family, refreshGoogle, queryClient]);

  // Warm resume (e.g. iOS app reopened after a while): reset any stuck auth
  // check and refresh quietly. The loaded calendar stays on screen because
  // the bundle keeps its data while refetching; Google refresh stays best-effort.
  // Reconnection: revalidate quietly; displayed events stay until replaced.
  useEffect(() => {
    const onOnline = () => void queryClient.invalidateQueries({ queryKey: FAMILY_BUNDLE_KEY });
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, [queryClient]);

  // Guard re-verification on resume is owned by the authenticated layout.
  useAppResume(() => {
    void queryClient.invalidateQueries({ queryKey: FAMILY_BUNDLE_KEY });
    if (!bundle.data?.family) return;
    void refreshGoogle()
      .then((result) => {
        if (result && (("applied" in result && (result.applied ?? 0) > 0) || result.skipped === "google_disconnected")) {
          queryClient.invalidateQueries({ queryKey: FAMILY_BUNDLE_KEY });
          invalidateTimesheetQueries(queryClient);
        }
      })
      .catch(() => {
        void queryClient.invalidateQueries({ queryKey: FAMILY_BUNDLE_KEY });
        invalidateTimesheetQueries(queryClient);
      });
  });

  // A category filter can point at a category that was just deleted in Family
  // settings. Drop the stale selection so the calendar never looks empty.
  const categories = bundle.data?.categories ?? [];
  const categoryMissing =
    !!selectedCategory &&
    selectedCategory !== UNCATEGORIZED_FILTER &&
    categories.length > 0 &&
    !categories.some((c) => c.id === selectedCategory);
  useEffect(() => {
    if (categoryMissing) setSelectedCategory(null);
  }, [categoryMissing]);
  const effectiveCategory: CategorySelection = categoryMissing ? null : selectedCategory;

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: FAMILY_BUNDLE_KEY });
    // Shift edits reconcile timesheets server-side; refresh mounted Timesheet views.
    invalidateTimesheetQueries(queryClient);
  };

  const createMutation = useMutation({
    mutationFn: (draft: EventDraft) =>
      create({ data: { calendar_source_id: null, ...draft } as EventInput }),
    onSuccess: invalidate,
  });
  const updateMutation = useMutation({
    mutationFn: (vars: {
      event_id: string;
      occurrence_day: string;
      scope: RecurrenceScope;
      input: EventInput;
    }) => update({ data: vars }),
    onSuccess: invalidate,
  });
  const deleteMutation = useMutation({
    mutationFn: (vars: { event_id: string; occurrence_day: string; scope: RecurrenceScope }) =>
      remove({ data: vars }),
    onSuccess: invalidate,
  });

  const reviewHouseholds = useReviewHouseholds();
  const value = useMemo<CalendarStore>(() => {
    const data = bundle.data;
    const members = data?.members ?? [];
    const memberStyles = buildMemberStyles(members);
    const memberById = Object.fromEntries(members.map((m) => [m.id, m]));
    // Until the bundle arrives, reuse the guard's server-verified role so
    // role-dependent controls hold their place instead of appearing late.
    const role = data?.family?.role ?? (data ? null : (scope?.role === "owner" || scope?.role === "editor" || scope?.role === "viewer" ? scope.role : null));

    return {
      loading: bundle.isPending && !bundle.isError,
      loadError: bundle.isError && !bundle.data,
      family: data?.family ?? null,
      role,
      canEdit: role === "owner" || role === "editor",
      isOwner: role === "owner",

      members,
      memberById,
      reviewHouseholds,
      memberStyles,
      styleFor: (id) => memberStyles[id] ?? FALLBACK_MEMBER_STYLE,
      sources: data?.sources ?? [],
      activities: data?.activities ?? [],
      events: data?.events ?? [],
      visibleEvents: (data?.events ?? []).filter(
        (event) =>
          isCoverage(event) || eventMatchesCategory(event, effectiveCategory, categories),
      ),
      categories: data?.categories ?? [],
      categoryAppearanceFor: (ref) => {
        // Babysitter-calendar events always wear the calendar's configured
        // colour; a category carried over from another calendar must not tint
        // them. Strip it before the normal resolution runs.
        const babysitterId = data?.family?.babysitter_calendar_source_id ?? null;
        if (
          babysitterId &&
          typeof ref === "object" &&
          ref !== null &&
          (ref as { calendar_source_id?: string | null }).calendar_source_id === babysitterId
        ) {
          const enabled = !!data?.family && reviewHouseholds.includes(data.family.id);
          const source = enabled ? data.sources.find(s => s.id === babysitterId) : undefined;
          return babysitterAppearance(ref, source, enabled, data?.categories ?? []);
        }
        return appearanceForEvent(data?.categories ?? [], ref);
      },
      resolvedCategoryIdFor: (ref) => resolvedCategoryId(data?.categories ?? [], ref),

      addEvent: async (draft) => {
        const result = await createMutation.mutateAsync(draft);
        if (result.timesheet_reconcile === "pending") notifyReconcilePending();
        return { event_id: result.id, google_sync: result.google_sync };
      },
      updateEvent: async (occurrence, draft, scope) => {
        const result = await updateMutation.mutateAsync({
          event_id: occurrence.event.id,
          occurrence_day: dayKey(occurrence.start),
          scope,
          input: {
            calendar_source_id: occurrence.event.calendar_source_id,
            ...draft,
          } as EventInput,
        });
        if (result.timesheet_reconcile === "pending") notifyReconcilePending();
        return { event_id: occurrence.event.id, google_sync: result.google_sync };
      },

      deleteEvent: async (occurrence, scope) => {
        const del = await deleteMutation.mutateAsync({
          event_id: occurrence.event.id,
          occurrence_day: dayKey(occurrence.start),
          scope,
        });
        if ((del as { timesheet_reconcile?: string } | undefined)?.timesheet_reconcile === "pending") notifyReconcilePending();
        if (del.google_sync === "pending" || del.google_sync === "failed") {
          void import("sonner").then(({ toast }) => toast.warning(
            del.google_sync === "failed"
              ? "Deleted from the family calendar. Google synchronization failed."
              : "Deleted from the family calendar. Google synchronization is still pending.",
          ));
        }
      },

      selectedMembers,
      toggleMember: (id) =>
        setSelectedMembers((prev) =>
          prev.includes(id) ? prev.filter((m) => m !== id) : [...prev, id],
        ),
      clearMembers: () => setSelectedMembers([]),

      selectedCategory: effectiveCategory,
      setSelectedCategory,

      copiedEvent,
      copyOccurrence: (occurrence) => setCopiedEvent(clipboardFromOccurrence(occurrence)),
      clearCopiedEvent: () => {
        setCopiedEvent(null);
        setPasteDate(null);
      },
      pasteDate,
      startPaste: setPasteDate,
      cancelPaste: () => setPasteDate(null),

      activeOccurrence: active?.occurrence ?? null,
      proposedStart: active?.proposedStart ?? null,
      openOccurrence: (occurrence, options) =>
        setActive({ occurrence, proposedStart: options?.proposedStart ?? null }),
      closeOccurrence: () => setActive(null),

      setVisibleRange,

      cachedAt: cached && bundle.data && bundle.dataUpdatedAt <= 1 ? cached.savedAt : null,
      refreshing: bundle.isFetching && !bundle.isLoading && !!bundle.data,
      refreshFailed: bundle.isError && !!bundle.data,
      loadingRange: bundle.isPlaceholderData && bundle.isFetching,
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reviewHouseholds, bundle.data, bundle.isLoading, bundle.isPending, bundle.isError, bundle.isFetching, bundle.isPlaceholderData, bundle.dataUpdatedAt, scope?.role, cached, selectedMembers, effectiveCategory, active, copiedEvent, pasteDate]);

  return <CalendarContext.Provider value={value}>{children}</CalendarContext.Provider>;
}

export function useCalendar(): CalendarStore {
  const ctx = useContext(CalendarContext);
  if (!ctx) throw new Error("useCalendar must be used inside CalendarProvider");
  return ctx;
}

/** Calendar save succeeded but timesheet updates are queued for automatic retry. */
function notifyReconcilePending() {
  void import("sonner").then(({ toast }) =>
    toast.warning("Event saved. Timesheet hours are still updating and will retry automatically."),
  );
}
