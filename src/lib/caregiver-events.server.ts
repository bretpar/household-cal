import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";
import type { EventInput, RecurrenceScope } from "./calendar-ops";
import { loadFamilyBundle, type Db } from "./calendar-ops";
import { loadSecureCaregiverOccurrences } from "./caregiver-occurrences.server";
import { assertCaregiverDateScope, caregiverEventDays, caregiverWritableSource } from "./caregiver-event-permissions";
import { canonicalRecurrenceRule } from "./google/mapping";
import { openReconcile, releaseReconcile, finishReconcile, shiftMembersOrNull } from "./calendar.functions";
import { formatInTimeZone } from "date-fns-tz";

export async function caregiverEventAccess(db: SupabaseClient<Database>, userId: string, familyId: string) {
  const membership = await db.from("family_users").select("id,role,family_member_id").eq("user_id", userId).eq("family_id", familyId).maybeSingle();
  if (membership.error || !membership.data || membership.data.role !== "viewer") throw new Error("Caregiver access required for this family");
  const profile = await db.from("babysitter_access_profiles").select("calendar_editable,date_scope").eq("family_user_id", membership.data.id).eq("family_id", familyId).maybeSingle();
  if (profile.error || !profile.data?.calendar_editable) throw new Error("This family calendar is Read Only");
  return { membership: membership.data, restricted: profile.data.date_scope === "shift_days_only" };
}

export async function caregiverEventForm(db: SupabaseClient<Database>, userId: string, familyId: string, from: string, to: string) {
  const access = await caregiverEventAccess(db, userId, familyId);
  const bundle = await loadFamilyBundle(db as unknown as Db, userId,
    (id, sources, range) => loadSecureCaregiverOccurrences(userId, id, sources, undefined, range, true),
    { from: from.slice(0, 10), to: to.slice(0, 10) }, familyId);
  if (!bundle.family) throw new Error("Family access changed");
  const family = await db.from("families").select("timezone").eq("id", familyId).single();
  if (family.error) throw new Error("Family access changed");
  return { ...bundle, sources: bundle.sources.filter(caregiverWritableSource),
    // The event form must never query the last-opened household for shift settings.
    caregiverMemberId: access.membership.family_member_id, restricted: access.restricted, timezone: family.data.timezone };
}

export type CaregiverEventMutation = { family_id: string; event_id: string | null; occurrence_day: string; scope: RecurrenceScope; input: EventInput | null; delete: boolean };

export async function mutateCaregiverEvent(db: SupabaseClient<Database>, userId: string, data: CaregiverEventMutation) {
  // Preflight authorizes privileged access, but is NOT used for date validation.
  await caregiverEventAccess(db, userId, data.family_id);
  const { supabaseAdmin: admin } = await import("@/integrations/supabase/client.server");
  // Capture before the validation authorization reads. A narrowing before it is
  // read below; a narrowing after it invalidates the atomic mutation snapshot.
  const snapshot = await admin.rpc("caregiver_calendar_snapshot", { _family: data.family_id });
  if (snapshot.error || !snapshot.data) throw new Error("Could not verify calendar access");
  const access = await caregiverEventAccess(db, userId, data.family_id);
  const family = await db.from("families").select("timezone,babysitter_calendar_source_id").eq("id", data.family_id).single();
  if (family.error) throw new Error("Family access changed");
  const timezone = family.data.timezone;
  const sources = await db.from("calendar_sources").select("*").eq("family_id", data.family_id);
  if (sources.error) throw new Error("Could not verify permitted calendars");
  const allowed = sources.data.filter(caregiverWritableSource);
  const original = data.event_id ? await admin.from("events").select("*").eq("family_id", data.family_id).eq("id", data.event_id).maybeSingle() : null;
  if (original?.error || (data.event_id && !original?.data)) throw new Error("Event not found");
  const event = original?.data;
  if (event && !allowed.some(s => s.id === event.calendar_source_id)) throw new Error("This event is Read Only or not permitted");
  const assignment = data.event_id ? await admin.from("babysitter_shifts").select("assignment,assignee_member_id").eq("event_id", data.event_id).maybeSingle() : null;
  if (assignment?.error) throw new Error("Could not verify shift ownership");
  if (assignment?.data && (assignment.data.assignment !== "caregiver" || assignment.data.assignee_member_id !== access.membership.family_member_id)) throw new Error("Another caregiver's shift cannot be changed");
  const input = data.input ? {
    ...data.input,
    // Caregivers never manage this household-only marker, including split occurrences.
    babysitter_needed: event?.babysitter_needed ?? false,
    recurrence_rule: event?.recurrence_rule && data.scope === "this" ? null : canonicalRecurrenceRule(data.input.recurrence_rule, data.input.member_weekdays),
  } : null;
  if (!data.delete && (!input || !allowed.some(s => s.id === input.calendar_source_id))) throw new Error("Choose a permitted writable calendar");
  if (input?.babysitter_assignment && input.calendar_source_id === family.data.babysitter_calendar_source_id &&
    (input.babysitter_assignment.kind !== "caregiver" || input.babysitter_assignment.family_member_id !== access.membership.family_member_id)) throw new Error("Only your own shift may be assigned");
  const days = input ? caregiverEventDays(input, timezone) : [];
  const eventDay = event ? event.all_day ? event.start_at.slice(0, 10) : formatInTimeZone(event.start_at, timezone, "yyyy-MM-dd") : data.occurrence_day;
  const first = [data.occurrence_day, event?.recurrence_rule ? data.occurrence_day : eventDay, ...days].sort()[0];
  const last = [data.occurrence_day, event?.recurrence_rule ? data.occurrence_day : eventDay, ...days].sort().at(-1);
  if (!first || !last || Date.parse(last) - Date.parse(first) > 120 * 86400000) throw new Error("Choose a nearer calendar date");
  const authorized = new Set<string>();
  if (access.restricted) {
    const visible = await loadSecureCaregiverOccurrences(userId, data.family_id, sources.data as never, undefined, { from: first, to: last }, true, authorized);
    if (event) {
      const occurrence = visible.find(e => e.caregiver_event_id === event.id && e.caregiver_occurrence_day === data.occurrence_day && e.caregiver_full_span);
      if (!occurrence) throw new Error("This event is not fully visible on an authorized shift date");
      days.push(...caregiverEventDays(occurrence, timezone));
    }
  } else if (event?.recurrence_rule) {
    const { seriesOccursOnKey } = await import("./family-data");
    if (!seriesOccursOnKey(event, eventDay, data.occurrence_day)) throw new Error("This occurrence no longer exists");
  }
  assertCaregiverDateScope(access.restricted, authorized, days, data.scope, Boolean(event?.recurrence_rule), Boolean(input?.recurrence_rule));
  const priorMembers = event ? await shiftMembersOrNull(data.family_id, [event.id]) : [];
  const hold = await openReconcile(data.family_id, priorMembers?.length ? priorMembers : []);
  const result = await admin.rpc("mutate_caregiver_calendar_event", { _user: userId, _family: data.family_id, _event: data.event_id as never, _day: data.occurrence_day,
    _scope: data.scope, _input: input as never, _delete: data.delete,
    _snapshot: JSON.stringify({ state: snapshot.data, date_scope: access.restricted ? "shift_days_only" : "all_permitted" }) });
  if (result.error || !result.data) {
    const { isDefinitelyRolledBackSqlstate } = await import("./calendar-ops");
    if (result.error && isDefinitelyRolledBackSqlstate(result.error.code)) await releaseReconcile(hold);
    throw new Error(result.error?.message ?? "Event save could not be confirmed");
  }
  const ids = [...new Set([result.data, ...(event ? [event.id] : [])])];
  const after = await shiftMembersOrNull(data.family_id, ids);
  await finishReconcile(data.family_id, hold, priorMembers === null || after === null ? [] : [...priorMembers, ...after]);
  // Existing delivery triggers persist delete identities; existing push drains saves/splits.
  const { pushWithDeadline } = await import("./google/push.server");
  const google_sync = await pushWithDeadline(data.family_id, ids);
  return { event_id: result.data, google_sync };
}