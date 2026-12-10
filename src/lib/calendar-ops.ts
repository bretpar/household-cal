/**
 * Household-scoped calendar read/write helpers.
 *
 * These run on the server with a Supabase client that is already scoped to the
 * authenticated user, so row-level security decides which household's rows are
 * visible or writable. Nothing here hard-codes a household, member or calendar.
 */

import type {
  CalendarEvent,
  CalendarSource,
  DisplayMode,
  EventParticipant,
  EventType,
  Family,
  FamilyActivity,
  FamilyMember,
  FamilyRole,
  MemberColor,
} from "@/lib/family-data";
import { canManageBabysitterNeeded } from "@/lib/family-data";
import type { EventCategory } from "@/lib/event-categories";
import { canonicalRecurrenceRule } from "@/lib/google/mapping";

/** Minimal shape of the Supabase client surface these helpers need. */
export type Db = { from: (table: string) => any; rpc?: (name: string, args: unknown) => any };

export interface EventInput {
  calendar_source_id: string | null;
  title: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  location: string | null;
  notes: string | null;
  event_type: EventType;
  /** OFC-only; omitted by older clients leaves an existing flag untouched. */
  babysitter_needed?: boolean;
  /** optional household category; null/undefined = Uncategorized */
  category_id?: string | null;
  recurrence_rule: string | null;
  /** yyyy-MM-dd last day the series may produce an occurrence, or null for open-ended. */
  recurrence_until?: string | null;
  member_ids: string[];
  /**
   * Optional per-person weekday rules inside one series, e.g. Bailey MO–TH and
   * Ellison TU–TH on the same School event. Members left out participate on
   * every occurrence.
   */
  member_weekdays?: Record<string, string[] | null> | undefined;
  /**
   * Babysitter-calendar shift assignment. Omitted = leave any existing
   * assignment untouched, including shifts on a previously selected calendar.
   */
  babysitter_assignment?: ShiftAssignment | undefined;
}

export type ShiftAssignment =
  /** stable caregiver record; a sign-in is not required */
  | { kind: "caregiver"; family_member_id: string }
  | { kind: "other"; name: string }
  | { kind: "none" };

/**
 * New assignments use the current household Babysitter calendar. Omitted or
 * hidden assignments never erase historical shifts on a previous calendar.
 */
export async function syncShiftAssignment(
  db: Db,
  familyId: string,
  eventId: string,
  input: Pick<EventInput, "calendar_source_id" | "all_day" | "babysitter_assignment">,
  opts: { keepMissingUnassigned?: boolean } = {},
): Promise<void> {
  if (input.babysitter_assignment === undefined) return;
  const { data: fam, error } = await db
    .from("families")
    .select("babysitter_calendar_source_id")
    .eq("id", familyId)
    .maybeSingle();
  if (error) throw error;
  const onBabysitter =
    !!input.calendar_source_id &&
    input.calendar_source_id === fam?.babysitter_calendar_source_id;
  if (!onBabysitter) return;
  const a = input.babysitter_assignment as ShiftAssignment | { kind: "caregiver"; family_user_id: string };
  let row: { assignment: string; family_user_id: string | null; assignee_name: string | null; assignee_member_id: string | null };
  if (a.kind === "caregiver") {
    // Legacy clients may still send a login id; resolve it to the caregiver record.
    let memberId = "family_member_id" in a ? a.family_member_id : null;
    if (!memberId && "family_user_id" in a) {
      const fu = await db.from("family_users").select("family_member_id").eq("id", a.family_user_id).eq("family_id", familyId).maybeSingle();
      memberId = (fu.data?.family_member_id as string | null) ?? null;
    }
    if (!memberId) throw new Error("Choose a babysitter");
    const m = await db
      .from("family_members")
      .select("id, role, active, removed_at")
      .eq("id", memberId)
      .eq("family_id", familyId)
      .maybeSingle();
    if (m.error) throw m.error;
    if (!m.data || m.data.role !== "caregiver" || !m.data.active || m.data.removed_at) {
      throw new Error("Choose an active caregiver");
    }
    // Link the caregiver's limited-view login (if any) so date unlocks keep working.
    const prof = await db
      .from("babysitter_access_profiles")
      .select("family_user_id, family_users!inner(family_member_id)")
      .eq("family_id", familyId)
      .eq("family_users.family_member_id", memberId)
      .limit(1);
    const fuId = ((prof.data ?? [])[0]?.family_user_id as string | undefined) ?? null;
    row = { assignment: "caregiver", family_user_id: fuId, assignee_name: null, assignee_member_id: memberId };
  } else if (a.kind === "other") {
    row = { assignment: "other", family_user_id: null, assignee_name: a.name.trim().slice(0, 120), assignee_member_id: null };
  } else {
    row = { assignment: "none", family_user_id: null, assignee_name: null, assignee_member_id: null };
  }
  if (row.assignment === "other" && !row.assignee_name) throw new Error("Enter the babysitter's name");
  if (row.assignment === "none" && opts.keepMissingUnassigned) {
    // Editing a legacy unassigned event (no shift row) must not create one.
    const existing = await db.from("babysitter_shifts").select("id").eq("event_id", eventId).eq("family_id", familyId).maybeSingle();
    if (existing.error) throw existing.error;
    if (!existing.data) return;
  }
  const del = await db.from("babysitter_shifts").delete().eq("event_id", eventId).eq("family_id", familyId);
  if (del.error) throw del.error;
  const ins = await db
    .from("babysitter_shifts")
    .insert({ family_id: familyId, event_id: eventId, ...row });
  if (ins.error) throw ins.error;
}


export type RecurrenceScope = "this" | "future" | "series";

export interface FamilyBundle {
  family: Family | null;
  members: FamilyMember[];
  sources: CalendarSource[];
  events: CalendarEvent[];
  activities: FamilyActivity[];
  categories: EventCategory[];
}


/** yyyy-MM-dd maths without timezone surprises. */
export function shiftDayKey(dayKey: string, days: number): string {
  const [y, m, d] = dayKey.split("-").map(Number);
  const date = new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, d ?? 1));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function asEventInput(data: unknown): EventInput {
  const raw = (data ?? {}) as Record<string, unknown>;
  if (typeof raw["title"] !== "string" || !raw["title"].trim()) {
    throw new Error("Please add an event name");
  }
  if (!Array.isArray(raw["member_ids"])) throw new Error("Choose at least one family member");
  return raw as unknown as EventInput;
}

/** Inclusive yyyy-mm-dd window of dates the caller is actually viewing. */
export interface EventRange {
  from: string;
  to: string;
}

export async function loadFamilyBundle(
  db: Db,
  userId: string,
  secureOccurrences?: (familyId: string, sources: CalendarSource[], range?: EventRange) => Promise<CalendarEvent[]>,
  range?: EventRange,
  onlyFamilyId?: string,
): Promise<FamilyBundle> {
  let membershipQuery = db
    .from("family_users")
    .select("family_id, role, families(id, name, babysitter_calendar_source_id)")
    .eq("user_id", userId);
  // Explicit household scope (still bound to the caller's own membership row).
  if (onlyFamilyId) membershipQuery = membershipQuery.eq("family_id", onlyFamilyId);
  const { data: memberships, error: mErr } = await membershipQuery
    .order("selected_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: true })
    .limit(1);
  if (mErr) throw mErr;

  const membership = memberships?.[0];
  if (!membership) {
    return {
      family: null,
      members: [],
      sources: [],
      events: [],
      activities: [],
      categories: [],
    };
  }

  const familyId = membership.family_id as string;
  // Caregivers limited to shift days see other events only on dates their own
  // assigned shifts occur; the exact per-occurrence narrowing happens client-side.
  let shiftDaysOnly = false;
  if (membership.role === "viewer") {
    const { data: prof } = await db
      .from("babysitter_access_profiles")
      .select("date_scope, family_users!inner(user_id)")
      .eq("family_id", familyId)
      .eq("family_users.user_id", userId)
      .maybeSingle();
    shiftDaysOnly = prof?.date_scope === "shift_days_only";
  }
  const family: Family = {
    id: familyId,
    name: membership.families?.name ?? "Family",
    role: membership.role as FamilyRole,
    babysitter_calendar_source_id:
      (membership.families as { babysitter_calendar_source_id?: string | null } | null)
        ?.babysitter_calendar_source_id ?? null,
  };

  const [membersRes, sourcesRes, eventsRes, activitiesRes, categoriesRes] = await Promise.all([
    db
      .from("family_members")
      .select("*")
      .eq("family_id", familyId)
      .order("sort_order", { ascending: true }),
    db
      .from("calendar_sources")
      .select("*")
      .eq("family_id", familyId)
      .order("sort_order", { ascending: true }),
    (() => {
      let q = db
        .from("events")
        .select("*, event_members(family_member_id, weekdays), babysitter_shifts(assignment, family_user_id, assignee_name, assignee_member_id), event_babysitter_needs(event_id)")
        .eq("family_id", familyId);
      if (range) {
        // Bounded load: one-off events overlapping the window (padded a day on
        // each side for timezone spill and multi-day spans) plus every
        // recurring master, whose occurrences are expanded client-side.
        const fromIso = `${shiftDayKey(range.from, -1)}T00:00:00Z`;
        const toIso = `${shiftDayKey(range.to, 2)}T00:00:00Z`;
        q = q.or(`and(start_at.lt.${toIso},end_at.gt.${fromIso}),recurrence_rule.not.is.null`);
      }
      return q;
    })(),

    db
      .from("activities")
      .select("*, activity_members(family_member_id)")
      .eq("family_id", familyId)
      .order("created_at", { ascending: true }),

    db
      .from("event_categories")
      .select("id, family_id, name, color, sort_order")
      .eq("family_id", familyId)
      .order("sort_order", { ascending: true }),
  ]);

  for (const res of [membersRes, sourcesRes, eventsRes, activitiesRes, categoriesRes]) {
    if (res.error) throw res.error;
  }

  const sources: CalendarSource[] = (sourcesRes.data ?? []).map((s: any) => ({
    id: s.id,
    family_id: s.family_id,
    name: s.name,
    provider: s.provider,
    external_calendar_id: s.external_calendar_id,
    display_mode: s.display_mode as DisplayMode,
    active: s.active,
    is_main: s.is_main ?? false,
    selectable_in_email: s.selectable_in_email ?? false,
    color: s.color ?? null,
    display_icon: s.display_icon ?? null,
    subscription_member_id: s.subscription_member_id ?? null,
    calendar_kind: (s.calendar_kind ?? "custom") as CalendarSource["calendar_kind"],
  }));
  const displayModeOf = new Map(sources.map((s) => [s.id, s.display_mode]));
  const sourceById = new Map(sources.map((s) => [s.id, s]));

  const members: FamilyMember[] = (membersRes.data ?? []).map((m: any) => ({
    id: m.id,
    family_id: m.family_id,
    name: m.name,
    initial: m.initial,
    color: m.color as MemberColor,
    role: m.role,
    access: m.access,
    active: m.active,
    sort_order: m.sort_order,
    removed_at: m.removed_at ?? null,
    caregiver_payment_type: m.caregiver_payment_type ?? null,
    timesheets_enabled: m.timesheets_enabled === true,
  }));

  const events: CalendarEvent[] = (eventsRes.data ?? []).map((e: any) => {
    const source = e.calendar_source_id ? sourceById.get(e.calendar_source_id) : undefined;
    // Connected calendars and user-created OFC calendars carry their own look;
    // the Family calendar and legacy rows keep category + coverage rendering.
    const styled =
      source?.provider === "google" ||
      source?.provider === "ics" ||
      (source?.provider === "local" && source.calendar_kind === "custom");
    return {
    id: e.id,
    family_id: e.family_id,
    calendar_source_id: e.calendar_source_id,
    display_mode:
      (e.calendar_source_id ? displayModeOf.get(e.calendar_source_id) : "events") ?? "events",
    // Subscription feeds (Apple/iCloud) are strictly read-only in the app.
    read_only: source?.provider === "ics",
    // Presentation metadata from the calendar's own appearance settings. Only
    // connected/imported calendars carry it; local household sources keep the
    // existing category + coverage rendering.
    source_color: styled ? ((source!.color ?? null) as MemberColor | null) : null,
    source_icon: styled ? (source!.display_icon ?? null) : null,
    source_name: styled ? source!.name : null,
    title: e.title,
    start_at: e.start_at,
    end_at: e.end_at,
    all_day: e.all_day,
    location: e.location,
    notes: e.notes,
    event_type: e.event_type,
    babysitter_needed: // Manager-only rows (RLS); caregivers never receive them.
      canManageBabysitterNeeded(family.role) &&
      (Array.isArray(e.event_babysitter_needs) ? e.event_babysitter_needs.length > 0 : !!e.event_babysitter_needs),
    category_id: e.category_id ?? null,
    recurrence_rule: e.recurrence_rule,
    recurrence_until: e.recurrence_until,
    excluded_dates: e.excluded_dates ?? [],
    needs_family_assignment: e.needs_family_assignment ?? false,
    created_at: e.created_at ?? null,
    updated_at: e.updated_at ?? null,
    split_from_event_id: e.split_from_event_id ?? null,
    split_from_date: e.split_from_date ?? null,
    external_event_id: e.external_event_id,
    external_recurring_event_id: e.external_recurring_event_id,

    participants: (e.event_members ?? []).map(
      (l: { family_member_id: string; weekdays: string[] | null }) => ({
        member_id: l.family_member_id,
        weekdays: (l.weekdays ?? null) as EventParticipant["weekdays"],
      }),
    ),
    member_ids: (e.event_members ?? []).map((l: { family_member_id: string }) => l.family_member_id),
    shift_assignment: shiftFrom(e.babysitter_shifts),
    ...(shiftDaysOnly
      ? shiftFrom(e.babysitter_shifts)?.kind === "caregiver"
        ? { is_my_shift: true }
        : { shift_gate: true }
      : {}),

    };
  });

  const activities: FamilyActivity[] = (activitiesRes.data ?? []).map((a: any) => ({
    id: a.id,
    family_id: a.family_id,
    name: a.name,
    event_type: a.event_type,
    location: a.location,
    schedule_label: a.schedule_label,
    recurrence_rule: a.recurrence_rule,
    active: a.active,
    member_ids: (a.activity_members ?? []).map(
      (l: { family_member_id: string }) => l.family_member_id,
    ),
  }));

  const categories: EventCategory[] = (categoriesRes.data ?? []).map((c: any) => ({
    id: c.id,
    family_id: c.family_id,
    name: c.name,
    color: c.color as MemberColor,
    sort_order: c.sort_order ?? 0,
  }));

  if (shiftDaysOnly) {
    // Fail closed: never return recurring masters to shift-days-only caregivers.
    if (!secureOccurrences) throw new Error("Calendar could not be loaded securely");
    const safe = events.filter((e) => !e.recurrence_rule);
    const seen = new Set(safe.map((e) => e.id));
    const extra = (await secureOccurrences(familyId, sources, range)).filter((e) => !seen.has(e.id));
    return { family, members, sources, events: [...safe, ...extra], activities, categories };
  }

  return { family, members, sources, events, activities, categories };
}

export function shiftFrom(rows: unknown): ShiftAssignment | null {
  const r = (Array.isArray(rows) ? rows[0] : rows) as
    | { assignment: string; family_user_id: string | null; assignee_name: string | null; assignee_member_id?: string | null }
    | undefined
    | null;
  if (!r) return null;
  if (r.assignment === "caregiver" && r.assignee_member_id)
    return { kind: "caregiver", family_member_id: r.assignee_member_id };
  if (r.assignment === "other") return { kind: "other", name: r.assignee_name ?? "" };
  return { kind: "none" };
}

/** The household the user may write to (owner or editor), defaulting to their first. */
export async function resolveWritableFamily(db: Db, userId: string): Promise<string> {
  const { data, error } = await db
    .from("family_users")
    .select("family_id, role")
    .eq("user_id", userId)
    .in("role", ["owner", "editor"])
    .order("selected_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw error;
  const familyId = data?.[0]?.family_id;
  if (!familyId) throw new Error("You do not have permission to change this calendar");
  return familyId;
}

/**
 * The household an existing event belongs to, but only when the caller may
 * write to *that* household. Editing/deleting must authorise against the
 * event's own household: users who belong to more than one would otherwise be
 * checked against their first writable household while the write targets a
 * different one, which row-level security then rejects outright.
 */
export async function resolveWritableFamilyForEvent(
  db: Db,
  userId: string,
  eventId: string,
): Promise<string> {
  const { data: event, error: eventError } = await db
    .from("events")
    .select("family_id")
    .eq("id", eventId)
    .single();
  if (eventError) throw eventError;
  const familyId = event?.family_id as string | undefined;
  if (!familyId) throw new Error("This event could not be found");

  const { data, error } = await db
    .from("family_users")
    .select("role")
    .eq("user_id", userId)
    .eq("family_id", familyId)
    .in("role", ["owner", "editor"])
    .limit(1);
  if (error) throw error;
  if (!data?.[0]) throw new Error("You do not have permission to change this calendar");
  return familyId;
}

export async function defaultEventSource(db: Db, familyId: string): Promise<string | null> {
  const { data: family } = await db
    .from("calendar_sources")
    .select("id")
    .eq("family_id", familyId)
    .eq("provider", "local")
    .eq("calendar_kind", "household_default")
    .eq("active", true)
    .order("sort_order", { ascending: true })
    .limit(1);
  if (family?.[0]?.id) return family[0].id as string;
  const { data } = await db
    .from("calendar_sources")
    .select("id")
    .eq("family_id", familyId)
    .eq("display_mode", "events")
    .order("sort_order", { ascending: true })
    .limit(1);
  return data?.[0]?.id ?? null;
}

/**
 * Server-side destination check: the calendar must belong to this household,
 * be active, and be a writable OFC (Family/custom) or Google calendar.
 */
export async function assertWritableDestination(
  db: Db,
  familyId: string,
  sourceId: string,
): Promise<void> {
  const { data, error } = await db
    .from("calendar_sources")
    .select("id, provider, active, calendar_kind")
    .eq("id", sourceId)
    .eq("family_id", familyId)
    .maybeSingle();
  if (error) throw error;
  const ok =
    !!data &&
    data.active === true &&
    (data.provider === "google" ||
      (data.provider === "local" &&
        (data.calendar_kind === "household_default" || data.calendar_kind === "custom")));
  if (!ok) throw new Error("That calendar can't receive new events. Pick another calendar.");
}

/**
 * Events imported from a read-only subscription (Apple/iCloud) can never be
 * edited or deleted inside the app — Apple Calendar owns them. Enforced here as
 * well as in the interface, so a stale page cannot bypass it.
 */
export async function assertEventEditable(db: Db, eventId: string): Promise<void> {
  const { data } = await db
    .from("events")
    .select("calendar_source_id")
    .eq("id", eventId)
    .maybeSingle();
  const sourceId = (data?.calendar_source_id ?? null) as string | null;
  if (!sourceId) return;
  const { data: source } = await db
    .from("calendar_sources")
    .select("provider")
    .eq("id", sourceId)
    .maybeSingle();
  if (source?.provider === "ics") {
    throw new Error(
      "This event is synced from Apple Calendar and is read only here. Make changes in Apple Calendar.",
    );
  }
}

export async function insertEvent(
  db: Db,
  familyId: string,
  input: EventInput,
  overrides: Record<string, unknown> = {},
): Promise<string> {
  const { data, error } = await db
    .from("events")
    .insert({
      family_id: familyId,
      calendar_source_id: input.calendar_source_id,
      title: input.title.trim(),
      start_at: input.start_at,
      end_at: input.end_at,
      all_day: input.all_day,
      location: input.location,
      notes: input.notes,
      event_type: input.event_type,
      babysitter_needed: input.babysitter_needed ?? false,
      category_id: input.category_id ?? null,
      recurrence_rule: canonicalRecurrenceRule(input.recurrence_rule, input.member_weekdays),
      recurrence_until: input.recurrence_rule ? (input.recurrence_until ?? null) : null,
      ...overrides,
    })
    .select("id")
    .single();
  if (error) throw error;
  await linkMembers(db, data.id, input.member_ids, input.member_weekdays ?? {});
  await syncShiftAssignment(db, familyId, data.id as string, input);
  return data.id as string;
}

export async function linkMembers(
  db: Db,
  eventId: string,
  memberIds: string[],
  memberWeekdays: Record<string, string[] | null> = {},
): Promise<void> {
  if (memberIds.length === 0) return;
  const { error } = await db.from("event_members").insert(
    memberIds.map((id) => {
      const days = memberWeekdays[id];
      return {
        event_id: eventId,
        family_member_id: id,
        // null = takes part in every occurrence of the series
        weekdays: days && days.length > 0 ? days : null,
      };
    }),
  );
  if (error) throw error;
}

/**
 * Rows an event update must push to Google: the edited event plus any row the
 * scope split off (the detached one-off from "This event only"). Deduped so a
 * retry of the same operation never pushes the same row twice.
 */
export function pushTargetsForUpdate(eventId: string, createdId: string | null): string[] {
  return createdId && createdId !== eventId ? [eventId, createdId] : [eventId];
}

/**
 * SQLSTATE classes that positively prove Postgres aborted the statement and
 * rolled the whole transaction back. `split_calendar_event_atomic` runs as a
 * single statement, so a server-reported rejection of its contents, its
 * constraints, its permissions or its own RAISE EXCEPTION means nothing was
 * written.
 *
 * Deliberately absent (outcome unknown or not confidently established, so the
 * Timesheet reconciliation hold must stay for hourly retry):
 * - 08007 transaction_resolution_unknown and every other class-08 connection
 *   failure: the commit decision may already have been made server-side.
 * - 40003 statement_completion_unknown and the rest of class 40: the code's own
 *   meaning is "we cannot tell you whether it applied".
 * - 53/55/57/58 resource, operator-intervention and system errors.
 * - any SQLSTATE not listed here, plus transport errors with no code at all.
 */
const DEFINITELY_ROLLED_BACK_SQLSTATE_PREFIXES = [
  "09", // triggered action exception
  "0A", // feature not supported
  "0B", // invalid transaction termination
  "0L", // invalid grantor
  "0P", // invalid role specification
  "22", // data exception, e.g. the date[] mismatch this RPC once failed on
  "23", // integrity constraint violation
  "24", // invalid cursor state
  "25", // invalid transaction state, e.g. read-only transaction
  "42", // syntax / access-rule violation, e.g. undefined column, bad type
  "P0", // PL/pgSQL error raised by the RPC's own guard clauses
] as const;

/**
 * True only when the error is positively identified as a rolled-back database
 * failure. Everything else — unknown codes, connection losses, ambiguous or
 * truncated responses — is reported as "maybe committed" so callers keep the
 * reconciliation hold rather than assuming the split never happened.
 */
export function isDefinitelyRolledBackSqlstate(code: unknown): boolean {
  if (typeof code !== "string" || !/^[0-9A-Z]{5}$/.test(code)) return false;
  const prefix = code.slice(0, 2);
  return (DEFINITELY_ROLLED_BACK_SQLSTATE_PREFIXES as readonly string[]).includes(prefix);
}

/** Returns the id of a newly created event when the scope split the series. */

export async function applyEventUpdate(
  db: Db,
  eventId: string,
  occurrenceDay: string,
  scope: RecurrenceScope,
  input: EventInput,
): Promise<string | null> {
  const { data: existing, error } = await db.from("events").select("*").eq("id", eventId).single();
  if (error) throw error;

  const familyId = existing.family_id as string;
  const sourceId = input.calendar_source_id ?? existing.calendar_source_id;
  if (sourceId && sourceId !== existing.calendar_source_id) {
    await assertWritableDestination(db, familyId, sourceId);
  }

  if (!existing.recurrence_rule || scope === "series") {
    const { error: updateError } = await db
      .from("events")
      .update({
        title: input.title.trim(),
        start_at: input.start_at,
        end_at: input.end_at,
        all_day: input.all_day,
        location: input.location,
        notes: input.notes,
        event_type: input.event_type,
        category_id: input.category_id ?? null,
        // membership/weekday edits decide the weekday set, so stale days from the
        // previous assignment (typically the original start weekday) are dropped
        recurrence_rule: canonicalRecurrenceRule(input.recurrence_rule, input.member_weekdays),
        recurrence_until: input.recurrence_rule ? (input.recurrence_until ?? null) : null,
        calendar_source_id: sourceId,
      })
      .eq("id", eventId);
    if (updateError) throw updateError;
    if (input.babysitter_needed === true) {
      const { error: flagError } = await db.from("event_babysitter_needs").upsert({ event_id: eventId, family_id: familyId }, { onConflict: "event_id", ignoreDuplicates: true });
      if (flagError) throw flagError;
    } else if (input.babysitter_needed === false) {
      const { error: flagError } = await db.from("event_babysitter_needs").delete().eq("event_id", eventId);
      if (flagError) throw flagError;
    }
    const { error: clearError } = await db.from("event_members").delete().eq("event_id", eventId);
    if (clearError) throw clearError;
    await linkMembers(db, eventId, input.member_ids, input.member_weekdays ?? {});
    await syncShiftAssignment(db, familyId, eventId, {
      ...input,
      calendar_source_id: sourceId,
    }, { keepMissingUnassigned: true });
    return null;
  }

  // One authenticated transaction creates the complete replacement and changes
  // the locked original; assignment inheritance is read inside that transaction.
  if (!db.rpc) throw new Error("Transactional calendar updates are unavailable");
  const { data: createdId, error: splitError } = await db.rpc("split_calendar_event_atomic", {
    _event: eventId,
    _day: occurrenceDay,
    _scope: scope,
    _input: {
      ...input,
      calendar_source_id: sourceId,
      recurrence_rule: scope === "this" ? null : canonicalRecurrenceRule(input.recurrence_rule, input.member_weekdays),
      member_weekdays: scope === "this" ? {} : input.member_weekdays ?? {},
    },
  });
  if (splitError) {
    // Only a positively identified abort (see isDefinitelyRolledBackSqlstate)
    // proves the split rolled back. Unknown-outcome codes such as 08007 and
    // 40003, connection failures and unrecognised codes stay unmarked, so the
    // caller keeps the Timesheet reconciliation hold for retry.
    const code = (splitError as { code?: unknown }).code;
    if (isDefinitelyRolledBackSqlstate(code)) {
      throw Object.assign(new Error(splitError.message), { code, splitRolledBack: true });
    }
    throw splitError;
  }
  if (typeof createdId !== "string") throw new Error("Calendar split could not be confirmed");
  return createdId;
}

export async function applyEventDelete(
  db: Db,
  eventId: string,
  occurrenceDay: string,
  scope: RecurrenceScope,
): Promise<void> {
  const { data: existing, error } = await db
    .from("events")
    .select("id, family_id, recurrence_rule")
    .eq("id", eventId)
    .single();
  if (error) throw error;

  if (!existing.recurrence_rule || scope === "series") {
    const { error: delError } = await db.from("events").delete().eq("id", eventId);
    if (delError) throw delError;
    return;
  }

  if (scope === "this") {
    // Merge against the locked database row, never a stale client snapshot.
    if (!db.rpc) throw new Error("Atomic calendar exclusions are unavailable");
    const { error: exError } = await db.rpc("merge_event_exclusions_atomic", {
      _family: existing.family_id,
      _event: eventId,
      _dates: [occurrenceDay],
      _source: "app",
    });
    if (exError) throw exError;
    return;
  }

  const { error: untilError } = await db
    .from("events")
    .update({ recurrence_until: shiftDayKey(occurrenceDay, -1) })
    .eq("id", eventId);
  if (untilError) throw untilError;
}

/**
 * Resolves the household the signed-in user already belongs to, without ever
 * creating one or granting access from an email address. Users with no
 * membership get `null` and are sent through onboarding; invited users must
 * accept their explicit invitation token first.
 */
export async function resolveMembership(
  admin: Db,
  userId: string,
): Promise<string | null> {
  await admin.from("profiles").upsert({ id: userId }, { onConflict: "id" });

  // A failed read is not "no membership": throw so callers never treat a
  // database/network error as confirmed household loss or send to onboarding.
  const { data: existing, error } = await admin
    .from("family_users")
    .select("family_id")
    .eq("user_id", userId)
    .order("selected_at", { ascending: false, nullsFirst: false })
    .order("created_at", { ascending: true })
    .limit(1);
  if (error) throw new Error(`Membership lookup failed: ${error.message}`);
  if (existing && existing.length > 0) return existing[0].family_id as string;

  return null;
}

