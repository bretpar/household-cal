import { scheduleDestinations, requireScheduleDestination } from "./schedule-destination.server";
import { refreshReviewPushes } from "./ios-push.server";
import { drainScheduleEmails } from "./schedule-notices.server";
import {
  publishFinalAgreement,
  type PublicationStore,
} from "./schedule-agreement-publication.server";
import type { Db } from "./calendar-ops";
import {
  agreementCommand,
  recoveryInput,
  exceptionSchema,
  agreementScope,
  retryPublication,
  type PublicationStatus,
  type AgreementReceipt,
  type ScheduleMonthEntry,
  type ManagerSettings,
  type ManagementInput,
  type AgreementScope,
  type CaregiverReview,
  type OwnerReview,
} from "./schedule-agreement";
import {
  canonical,
  check,
  receipt,
  review,
  transition,
  type Actor,
  type State,
} from "./schedule-agreement-engine.server";

import { scheduleAgreementsEnabled } from "./schedule-agreement-gate";
import { existingMonthShifts, monthDates } from "./schedule-builder";

// The browser can only discover its own memberships. Every operation rechecks
// this service-only allowlist, even when a client has cached an earlier result.
async function enabledHouseholds(ids?: string[]): Promise<string[]> {
  check(scheduleAgreementsEnabled, "Schedule agreements disabled");
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const query = (supabaseAdmin as unknown as Db)
    .from("schedule_agreement_households")
    .select("family_id");
  const rows = await (ids ? query.in("family_id", ids) : query);
  check(!rows.error && rows.data);
  return rows.data.map((r: { family_id: string }) => r.family_id);
}

export async function reviewHouseholds(db: Db, userId: string) {
  if (!scheduleAgreementsEnabled) return [];
  const memberships = await db
    .from("family_users")
    .select("family_id")
    .eq("user_id", userId)
    .in("role", ["owner", "editor", "viewer"]);
  check(!memberships.error && memberships.data);
  const ids = memberships.data.map((r: { family_id: string }) => r.family_id);
  return ids.length ? enabledHouseholds(ids) : [];
}

async function requireHousehold(id: string) {
  check((await enabledHouseholds([id])).includes(id), "Schedule agreements disabled");
}

async function linkedRoster(admin: Db, familyId: string, ids: string[]) {
  const links = await admin
    .from("family_users")
    .select("user_id,family_member_id,babysitter_access_profiles!inner(family_user_id)")
    .eq("babysitter_access_profiles.family_id", familyId)
    .eq("family_id", familyId)
    .eq("role", "viewer")
    .in("family_member_id", ids);
  const members = await admin
    .from("family_members")
    .select("id")
    .eq("family_id", familyId)
    .eq("role", "caregiver")
    .eq("active", true)
    .is("removed_at", null)
    .in("id", ids);
  check(!members.error && members.data && !links.error && links.data);
  if (members.data.length !== ids.length || links.data.length !== ids.length) return null;
  const roster: Record<string, string> = {};
  for (const link of links.data) {
    if (!link.user_id || roster[link.family_member_id]) return null;
    roster[link.family_member_id] = link.user_id;
  }
  return roster;
}

// Owner preview only. Never send account IDs to the browser.
export async function approvalAvailable(admin: Db, familyId: string, ids: string[]) {
  if (!ids.length || !scheduleAgreementsEnabled || !(await enabledHouseholds([familyId])).includes(familyId)) return false;
  return !!(await linkedRoster(admin, familyId, ids));
}

async function context(db: Db, userId: string, scope: AgreementScope) {
  const { familyId, month, agreementId } = scope;
  await requireHousehold(familyId);
  const membership = await db
    .from("family_users")
    .select("role")
    .eq("family_id", familyId)
    .eq("user_id", userId)
    .single();
  check(!membership.error && membership.data);
  const actor: Actor = { userId, memberId: null };
  if (!["owner", "editor"].includes(membership.data.role)) {
    check(membership.data.role === "viewer" && db.rpc);
    const member = await db.rpc("my_caregiver_member_id", { _family_id: familyId });
    check(!member.error && member.data);
    actor.memberId = member.data;
  }
  // Pending schema is deliberately absent from generated production types.
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as Required<Db>;
  const rows = () =>
    admin
      .from("schedule_agreement_log")
      .select("seq,state,request")
      .eq("family_id", familyId)
      .eq("month", month + "-01")
      .eq("agreement_id", agreementId);
  const latest = await rows().order("seq", { ascending: false }).limit(1).maybeSingle();
  check(!latest.error);
  const state: State | null = latest.data?.state ?? null;
  async function resolve(ids: string[]) {
    const roster = await linkedRoster(admin, familyId, ids);
    check(roster);
    return roster;
  }
  const settings = actor.memberId ? null : await management(userId, { familyId });
  const readOnly =
    !actor.memberId && (!settings?.canManage || (!!state && state.ownerId !== userId));
  if (state) {
    const listed = await monthIndex(userId, familyId, !!actor.memberId);
    check(
      listed.some((item) => item.agreementId === agreementId && item.month === month),
      "Inactive agreement",
    );
    if (actor.memberId) review(state, actor);
    // A former colleague leaving must not erase a participant's published history.
    const published = listed.some(
      (item) => item.agreementId === agreementId && item.status === "published",
    );
    if (!published) check(canonical(await resolve(state.required)) === canonical(state.roster));
  }
  return { readOnly, actor, admin, state, rows, resolve, seq: latest.data?.seq ?? 0 };
}

// Adapter identity is supplied by requireSupabaseAuth. No direct table access.
export async function readAgreement(
  db: Db,
  userId: string,
  input: unknown,
): Promise<OwnerReview | CaregiverReview> {
  check(scheduleAgreementsEnabled, "Schedule agreements disabled");
  const { state, actor, admin, readOnly, seq } = await context(
    db,
    userId,
    agreementScope.parse(input),
  );
  check(state);
  const view = review(state, actor, readOnly);
  if (view.role === "owner") {
    view.readOnly = readOnly;
    view.seq = seq;
  }
  const publication = state.status === "agreed" ? await publicationRecord(admin, state) : null;
  if (publication) view.status = publication.status;
  {
    const { loadFamilyBundle } = await import("./calendar-ops");
    const { loadSecureCaregiverOccurrences } = await import("./caregiver-occurrences.server");
    const range = { from: state.month + "-01", to: monthDates(state.month).at(-1)! };
    const bundle = await loadFamilyBundle(
      db,
      userId,
      (familyId, sources, r) =>
        loadSecureCaregiverOccurrences(userId, familyId, sources, undefined, r),
      range,
      state.familyId,
    );
    check(bundle.family?.id === state.familyId);
    const events = bundle.events.filter(
      (e) =>
        e.calendar_source_id === state.source &&
        (view.role === "owner" ||
          (e.shift_assignment?.kind === "caregiver" &&
            e.shift_assignment.family_member_id === actor.memberId)),
    );
    // Secure recurring occurrences have synthetic IDs. Match their master and
    // instant on the server, independently of the submitted comparison times.
    const masters = new Map(events.map((e) => [e.id, e.caregiver_event_id ?? e.id]));
    const covered = new Set(state.ops.map((op) => op.original?.occurrenceKey));
    const comparisons =
      view.role === "owner" ? (view.counter?.changes ?? view.previousChanges) : view.changes;
    for (const change of comparisons ?? []) {
      const key = state.previousTerms?.[change.id]?.occurrenceKey;
      if (key) covered.add(key);
    }
    // Journal identity survives subsequent edits to a published shift. Only
    // mark already-authorized occurrences. Never expose event or run IDs.
    const publishedEvents = new Set<string>();
    const finalized = view.role === "caregiver" && view.status === "published";
    if (finalized && events.length) {
      check(publication?.run_id);
      const applied = await admin
        .from("babysitter_schedule_publish_ops")
        .select("draft_shift_id,event_id")
        .eq("family_id", state.familyId)
        .eq("run_id", publication.run_id)
        .eq("status", "applied");
      check(!applied.error && applied.data);
      const own = new Set(view.changes.filter((c) => c.after).map((c) => c.id));
      for (const op of applied.data) {
        if (op.event_id && own.has(op.draft_shift_id)) publishedEvents.add(op.event_id);
      }
    }
    const names = new Map(bundle.members.map((m) => [m.id, m.name]));
    view.confirmed = existingMonthShifts(events, state.month, state.timeZone, {}).map(
      ({ date, start, end, title, endDate, allDay, eventId, startAt, assignment }) => ({
        date,
        start,
        end,
        title,
        endDate,
        allDay,
        coveredByProposal: covered.has(`${masters.get(eventId)}-${startAt}`),
        ...(finalized && {
          agreedOccurrence:
            publishedEvents.has(eventId) || covered.has(`${masters.get(eventId)}-${startAt}`),
        }),
        ...(view.role === "owner"
          ? {
              caption:
                assignment.kind === "caregiver"
                  ? (names.get(assignment.family_member_id) ?? "Caregiver")
                  : assignment.kind === "other"
                    ? assignment.name
                    : "Unassigned",
            }
          : {}),
      }),
    );
  }
  if (view.role === "owner") {
    const members = await admin
      .from("family_members")
      .select("id,name")
      .eq("family_id", state.familyId)
      .in("id", state.required);
    check(
      !members.error &&
        (view.status === "published" || members.data.length === state.required.length),
    );
    view.names = Object.fromEntries(
      members.data.map((m: { id: string; name: string }) => [m.id, m.name]),
    );
  }
  if (
    view.role === "owner"
      ? !readOnly && view.status === "awaiting_owner"
      : view.status === "awaiting_caregivers" && !view.accepted
  ) {
    const saved = await admin
      .from("schedule_review_drafts")
      .select("revision,content")
      .eq("family_id", state.familyId)
      .eq("month", state.month + "-01")
      .eq("agreement_id", state.agreementId)
      .eq("version", state.version)
      .eq("actor_id", userId)
      .maybeSingle();
    check(!saved.error);
    if (saved.data)
      view.recovery = {
        revision: saved.data.revision,
        draft: exceptionSchema.parse(saved.data.content),
      };
  }
  return view;
}

export async function submitAgreement(
  db: Db,
  userId: string,
  input: unknown,
): Promise<AgreementReceipt> {
  check(scheduleAgreementsEnabled, "Schedule agreements disabled");
  const cmd = agreementCommand.parse(input);
  const { actor, admin, state, rows, resolve, seq, readOnly } = await context(db, userId, cmd);
  check(!readOnly, "Schedule Manager required");
  const existing = async () =>
    (await monthIndex(userId, cmd.familyId, false)).find((item) => item.month === cmd.month);
  if (cmd.action === "propose") {
    check(!actor.memberId);
    const duplicate = await existing();
    if (duplicate && duplicate.agreementId !== cmd.agreementId) return duplicate;
  }
  const prior = await rows().eq("actor_id", userId).eq("request_id", cmd.requestId).maybeSingle();
  check(!prior.error);
  if (prior.data) {
    check(canonical(prior.data.request) === canonical(cmd), "Request ID reused");
    if (cmd.action === "propose") {
      const current = await existing();
      if (current) return { ...current, existing: true };
    }
    const original = receipt(prior.data.state);
    if (original.status === "agreed") original.status = await publicationStore(admin, cmd).status();
    return original;
  }
  const { loadPublishPlan } = await import("./schedule-publish.server");
  const next = await transition(
    state,
    actor,
    cmd,
    async (owner, draft) => {
      const membership = await admin
        .from("family_users")
        .select("role")
        .eq("family_id", cmd.familyId)
        .eq("user_id", owner)
        .in("role", ["owner", "editor"])
        .single();
      check(!membership.error && membership.data);
      return loadPublishPlan(admin, owner, cmd.familyId, cmd.month, { candidate: draft });
    },
    resolve,
  );
  if (cmd.action === "propose") {
    await requireScheduleDestination(admin, cmd.familyId, next.source);
    const preview = await admin
      .from("babysitter_schedule_publish_previews")
      .select("plan,event_versions")
      .eq("id", cmd.previewId)
      .eq("created_by", userId)
      .eq("family_id", cmd.familyId)
      .eq("draft_id", cmd.draftId)
      .eq("draft_revision", cmd.draftRevision)
      .single();
    check(
      !preview.error &&
        preview.data &&
        preview.data.plan.babysitterSourceId === next.source &&
        canonical(
          preview.data.plan.ops.filter((op: { kind: string }) => op.kind !== "unchanged"),
        ) === canonical(next.ops) &&
        canonical(preview.data.event_versions) === canonical(next.versions),
      "Refresh the schedule preview.",
    );
  }
  const result = await admin.rpc("append_schedule_agreement", {
    _actor: userId,
    _expected: seq,
    _request: cmd,
    _state: next,
  });
  if (result.error && cmd.action === "propose") {
    const winner = await existing();
    if (winner && winner.agreementId !== cmd.agreementId) return winner;
  }
  check(!result.error && result.data, "Agreement changed or unavailable. Reload before retrying.");
  const response = receipt(result.data);
  if (response.status === "agreed") {
    const store = publicationStore(admin, cmd);
    try {
      response.status = await publishFinalAgreement(cmd, store);
    } catch {
      response.status = await store.status();
    }
  }
  await Promise.all([drainScheduleEmails(cmd), refreshReviewPushes(cmd.familyId)]);
  return response;
}

async function publicationRecord(admin: Required<Db>, scope: AgreementScope) {
  const row = await admin
    .from("schedule_agreement_publications")
    .select("status,run_id")
    .eq("family_id", scope.familyId)
    .eq("month", scope.month + "-01")
    .eq("agreement_id", scope.agreementId)
    .single();
  check(!row.error && row.data);
  return row.data;
}

function publicationStore(admin: Required<Db>, scope: AgreementScope): PublicationStore {
  const args = {
    _family: scope.familyId,
    _month: scope.month + "-01",
    _agreement: scope.agreementId,
  };
  return {
    async status() {
      return (await publicationRecord(admin, scope)).status;
    },
    async claim() {
      const row = await admin.rpc("claim_schedule_agreement", args);
      check(!row.error && row.data);
      return row.data;
    },
    async plan(state) {
      const owner = await admin
        .from("family_users")
        .select("role")
        .eq("family_id", state.familyId)
        .eq("user_id", state.ownerId)
        .in("role", ["owner", "editor"])
        .single();
      check(!owner.error && owner.data);
      const { loadPublishPlan, publishGateOpen } = await import("./schedule-publish.server");
      check(await publishGateOpen(state.familyId, state.ownerId));
      await requireScheduleDestination(admin, state.familyId, state.source);
      return loadPublishPlan(admin, state.ownerId, state.familyId, state.month, {
        candidate: state.draft,
      });
    },
    async finish(token, ready) {
      const row = await admin.rpc("finish_schedule_agreement", {
        ...args,
        _token: token,
        _ready: ready,
      });
      check(!row.error && row.data);
      return row.data;
    },
  };
}

export async function retryAgreementPublication(
  db: Db,
  userId: string,
  input: unknown,
): Promise<AgreementReceipt> {
  check(scheduleAgreementsEnabled, "Schedule agreements disabled");
  const scope = retryPublication.parse(input);
  const { actor, state, admin, readOnly } = await context(db, userId, scope);
  check(!readOnly);
  check(
    !actor.memberId &&
      state &&
      state.ownerId === userId &&
      state.status === "agreed" &&
      state.version === scope.version,
  );
  const status = await publishFinalAgreement(scope, publicationStore(admin, scope));
  await Promise.all([drainScheduleEmails(scope), refreshReviewPushes(scope.familyId)]);
  return { ...receipt(state), status };
}

// Recover even if the accepting process stopped immediately after the log append.
export async function drainAgreementPublications() {
  if (!scheduleAgreementsEnabled) return;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as Required<Db>;
  const enabled = await enabledHouseholds();
  if (!enabled.length) return;
  const pending = await admin
    .from("schedule_agreement_publications")
    .select("family_id,month,agreement_id")
    .in("family_id", enabled)
    .neq("status", "published")
    .lte("available_at", new Date().toISOString())
    .order("available_at")
    .limit(20);
  check(!pending.error);
  for (const row of pending.data) {
    const scope = {
      familyId: row.family_id,
      month: row.month.slice(0, 7),
      agreementId: row.agreement_id,
    };
    try {
      await publishFinalAgreement(scope, publicationStore(admin, scope));
      await refreshReviewPushes(scope.familyId);
    } catch {
      console.error("Agreement publication recovery unavailable");
    }
  }
}

export async function management(
  userId: string,
  { familyId, change }: ManagementInput,
): Promise<ManagerSettings> {
  await requireHousehold(familyId);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const result = await (supabaseAdmin as unknown as Required<Db>).rpc("schedule_management", {
    _family: familyId,
    _actor: userId,
    _change: change ?? null,
  });
  check(!result.error && result.data, "Schedule management unavailable. Refresh before retrying.");
  if (change) await refreshReviewPushes(familyId);
  return result.data;
}

async function monthIndex(
  userId: string,
  familyId: string,
  caregiver: boolean,
): Promise<ScheduleMonthEntry[]> {
  await requireHousehold(familyId);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const result = await (supabaseAdmin as unknown as Required<Db>).rpc("schedule_month_index", {
    _family: familyId,
    _actor: userId,
    _caregiver: caregiver,
  });
  check(!result.error && Array.isArray(result.data));
  return result.data;
}
export async function listCaregiverAgreements(db: Db, userId: string, familyId: string) {
  check(scheduleAgreementsEnabled, "Schedule agreements disabled");
  check(db.rpc);
  const me = await db.rpc("my_caregiver_member_id", { _family_id: familyId });
  check(!me.error && me.data);
  return monthIndex(userId, familyId, true);
}
export async function ownerAgreementScopes(db: Db, userId: string, familyId: string) {
  check(scheduleAgreementsEnabled, "Schedule agreements disabled");
  const owner = await db
    .from("family_users")
    .select("role")
    .eq("family_id", familyId)
    .eq("user_id", userId)
    .single();
  check(!owner.error && ["owner", "editor"].includes(owner.data?.role));
  return monthIndex(userId, familyId, false);
}

// Older calendar-only months have no synthetic agreement, version or approvals.
export async function calendarHistory(
  db: Db,
  userId: string,
  { familyId, month, caregiver }: { familyId: string; month: string; caregiver: boolean },
) {
  await requireHousehold(familyId);
  const membership = await db
    .from("family_users")
    .select("id,role,family_member_id")
    .eq("family_id", familyId)
    .eq("user_id", userId)
    .single();
  check(!membership.error && membership.data);
  const member = membership.data.family_member_id;
  if (caregiver) {
    check(membership.data.role === "viewer" && member && db.rpc);
    const me = await db.rpc("my_caregiver_member_id", { _family_id: familyId });
    check(!me.error && me.data === member);
  } else check(["owner", "editor"].includes(membership.data.role));
  const family = await db.from("families").select("timezone").eq("id", familyId).single();
  check(!family.error && family.data);
  const { formatInTimeZone } = await import("date-fns-tz");
  check(month < formatInTimeZone(new Date(), family.data.timezone, "yyyy-MM"));
  const { loadFamilyBundle } = await import("./calendar-ops");
  const { loadSecureCaregiverOccurrences } = await import("./caregiver-occurrences.server");
  const bundle = await loadFamilyBundle(
    db,
    userId,
    (id, sources, r) => loadSecureCaregiverOccurrences(userId, id, sources, undefined, r),
    { from: month + "-01", to: monthDates(month).at(-1)! },
    familyId,
  );
  check(bundle.family?.id === familyId);
  const { caregiverShiftOwnership } = await import("./caregiver-shift-ownership.server");
  const eventId = (e: (typeof bundle.events)[number]) => e.caregiver_event_id ?? e.id;
  const ownership = caregiver
    ? await caregiverShiftOwnership(
        familyId,
        membership.data.id,
        member,
        bundle.events.map(eventId),
      )
    : null;
  const events = bundle.events.filter((e) =>
    ownership ? ownership.get(eventId(e)) === true : !!e.shift_assignment,
  );
  return existingMonthShifts(events, month, family.data.timezone, {}).map(
    ({ date, start, end, endDate, allDay, title }) => ({
      date,
      start,
      end,
      endDate,
      allDay,
      title,
    }),
  );
}

export async function saveReviewDraft(db: Db, userId: string, input: unknown): Promise<number> {
  check(scheduleAgreementsEnabled, "Schedule agreements disabled");
  const cmd = recoveryInput.parse(input);
  const { actor, state, admin, readOnly } = await context(db, userId, cmd);
  check(!readOnly);
  check(state && state.version === cmd.version);
  const v = review(state, actor);
  check(
    v.role === "owner"
      ? v.status === "awaiting_owner"
      : v.status === "awaiting_caregivers" && !v.accepted,
  );
  const { edits, comments, recipients } = cmd.draft;
  check(
    Object.keys(edits).length <= 500 &&
      Object.keys(comments).every((date) => date.startsWith(cmd.month + "-")),
  );
  check(
    !recipients ||
      (v.role === "owner" && Object.values(recipients).every((id) => state.required.includes(id))),
  );
  for (const [id, edit] of Object.entries(edits)) {
    if (edit.kind !== "remove") check(edit.date.startsWith(cmd.month + "-"));
    if (edit.kind !== "add") {
      check(id === edit.id);
      check(
        v.role === "owner"
          ? v.ops.some((op) => op.shiftId === id) || v.counter?.changes.some((c) => c.id === id)
          : v.changes.some((c) => c.id === id && c.editable),
      );
    }
  }
  const saved = await admin.rpc("save_schedule_review_draft", { _actor: userId, _input: cmd });
  check(!saved.error && saved.data === cmd.revision + 1, "Draft changed. Reload before editing.");
  return saved.data;
}

// Change only the shared calendar field. Keep the default caregiver intact,
// and reject stale pickers if another owner already chose a destination.
export async function ownerDestination(
  db: Db,
  userId: string,
  {
    familyId,
    mapped,
    selection,
  }: {
    familyId: string;
    mapped: string | null;
    selection?: string | undefined;
  },
) {
  await requireHousehold(familyId);
  const owner = await db
    .from("family_users")
    .select("role")
    .eq("family_id", familyId)
    .eq("user_id", userId)
    .single();
  check(
    !owner.error &&
      ["owner", "editor"].includes(owner.data?.role) &&
      (await management(userId, { familyId })).canManage,
  );
  const family = await db
    .from("families")
    .select("babysitter_calendar_source_id")
    .eq("id", familyId)
    .single();
  check(!family.error && family.data?.babysitter_calendar_source_id === mapped);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const options = await scheduleDestinations(supabaseAdmin, familyId, mapped);
  if (!selection) return options;
  const selected = options.choices.find((c) => c.id === selection);
  check(!options.selected && selected);
  const update = db
    .from("families")
    .update({ babysitter_calendar_source_id: selection })
    .eq("id", familyId);
  const saved = await (
    mapped
      ? update.eq("babysitter_calendar_source_id", mapped)
      : update.is("babysitter_calendar_source_id", null)
  )
    .select("id")
    .single();
  check(!saved.error && saved.data);
  return { selected, choices: [] };
}
