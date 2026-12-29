import {
  publishFinalAgreement,
  type PublicationStore,
} from "./schedule-agreement-publication.server";
import type { Db } from "./calendar-ops";
import {
  agreementCommand,
  agreementScope,
  retryPublication,
  type PublicationStatus,
  type AgreementReceipt,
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

async function context(db: Db, userId: string, scope: AgreementScope) {
  const { familyId, month, agreementId } = scope;
  const membership = await db
    .from("family_users")
    .select("role")
    .eq("family_id", familyId)
    .eq("user_id", userId)
    .single();
  check(!membership.error && membership.data);
  const actor: Actor = { userId, memberId: null };
  if (membership.data.role !== "owner") {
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
    check(
      !members.error &&
        members.data.length === ids.length &&
        !links.error &&
        links.data.length === ids.length,
    );
    const roster: Record<string, string> = {};
    for (const link of links.data) {
      check(link.user_id && !roster[link.family_member_id]);
      roster[link.family_member_id] = link.user_id;
    }
    return roster;
  }
  if (state) {
    review(state, actor);
    check(canonical(await resolve(state.required)) === canonical(state.roster));
  }
  return { actor, admin, state, rows, resolve, seq: latest.data?.seq ?? 0 };
}

// Adapter identity is supplied by requireSupabaseAuth. No direct table access.
export async function readAgreement(
  db: Db,
  userId: string,
  input: unknown,
): Promise<OwnerReview | CaregiverReview> {
  check(scheduleAgreementsEnabled, "Schedule agreements disabled");
  const { state, actor, admin } = await context(db, userId, agreementScope.parse(input));
  check(state);
  const view = review(state, actor);
  if (state.status === "agreed") view.status = await publicationStore(admin, state).status();
  if (view.role === "caregiver") {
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
    view.confirmed = existingMonthShifts(
      bundle.events.filter(
        (e) =>
          e.calendar_source_id === state.source &&
          e.shift_assignment?.kind === "caregiver" &&
          e.shift_assignment.family_member_id === actor.memberId,
      ),
      state.month,
      state.timeZone,
      {},
    ).map(({ date, start, end, title, endDate, allDay }) => ({
      date,
      start,
      end,
      title,
      endDate,
      allDay,
    }));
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
  const { actor, admin, state, rows, resolve, seq } = await context(db, userId, cmd);
  const prior = await rows().eq("actor_id", userId).eq("request_id", cmd.requestId).maybeSingle();
  check(!prior.error);
  if (prior.data) {
    check(canonical(prior.data.request) === canonical(cmd), "Request ID reused");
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
        .eq("role", "owner")
        .single();
      check(!membership.error && membership.data);
      return loadPublishPlan(admin, owner, cmd.familyId, cmd.month, { candidate: draft });
    },
    resolve,
  );
  const result = await admin.rpc("append_schedule_agreement", {
    _actor: userId,
    _expected: seq,
    _request: cmd,
    _state: next,
  });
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
  return response;
}

function publicationStore(admin: Required<Db>, scope: AgreementScope): PublicationStore {
  const args = {
    _family: scope.familyId,
    _month: scope.month + "-01",
    _agreement: scope.agreementId,
  };
  return {
    async status() {
      const row = await admin
        .from("schedule_agreement_publications")
        .select("status")
        .eq("family_id", args._family)
        .eq("month", args._month)
        .eq("agreement_id", args._agreement)
        .single();
      check(!row.error && row.data);
      return row.data.status;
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
        .eq("role", "owner")
        .single();
      check(!owner.error && owner.data);
      const { loadPublishPlan, publishGateOpen } = await import("./schedule-publish.server");
      check(await publishGateOpen(state.familyId, state.ownerId));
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
  const { actor, state, admin } = await context(db, userId, scope);
  check(
    !actor.memberId &&
      state &&
      state.ownerId === userId &&
      state.status === "agreed" &&
      state.version === scope.version,
  );
  return {
    ...receipt(state),
    status: await publishFinalAgreement(scope, publicationStore(admin, scope)),
  };
}

// Recover even if the accepting process stopped immediately after the log append.
export async function drainAgreementPublications() {
  if (!scheduleAgreementsEnabled) return;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const admin = supabaseAdmin as unknown as Required<Db>;
  const pending = await admin
    .from("schedule_agreement_publications")
    .select("family_id,month,agreement_id")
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
    } catch {
      console.error("Agreement publication recovery unavailable");
    }
  }
}

export async function listCaregiverAgreements(
  db: Db,
  userId: string,
  familyId: string,
): Promise<AgreementScope[]> {
  check(scheduleAgreementsEnabled, "Schedule agreements disabled");
  check(db.rpc);
  const me = await db.rpc("my_caregiver_member_id", { _family_id: familyId });
  check(!me.error && me.data);
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const rows = await (supabaseAdmin as unknown as Required<Db>).rpc("caregiver_agreement_scopes", {
    _family: familyId,
    _user: userId,
  });
  check(!rows.error && rows.data);
  return rows.data.map((r: { month: string; agreement_id: string }) =>
    agreementScope.parse({ familyId, month: r.month.slice(0, 7), agreementId: r.agreement_id }),
  );
}
