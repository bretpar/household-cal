/**
 * Two-way Google Calendar synchronisation.
 *
 * Server-only. Every function here runs with the service-role client because it
 * has to write sync bookkeeping that no client may touch; household isolation is
 * enforced by always scoping queries to a `family_id` that the caller already
 * proved access to (or that came from a stored connection row).
 *
 * Direction of ownership:
 *  - Google owns title text, times, all-day, location, description, recurrence
 *    and cancellation.
 *  - The app owns family assignments, per-person weekday branches, event type,
 *    household permissions and every other app-only field. None of those are
 *    ever inferred from a Google title.
 */

import {
  branchAnchoredTimes,
  branchPushWeekdays,
  branchRecurrenceReview,
  branchTimeReview,
  branchTitleReview,
  calendarNameChange,
  cancellationAction,
  computeBranches,
  classifyGoogleFailure,
  exceptionCancellationAction,
  exceptionEventFields,
  fromGoogleRecurrence,
  isExceptionLink,
  isInstanceEventId,

  missingBranchKeys,
  obsoleteBranchLinks,
  occurrenceWallClockDrifted,
  remoteRecurringBodyIsStale,
  remoteRecurringTimesAreAmbiguous,
  originalStartKey,
  sameOriginalStart,
  localRuleFromGoogle,
  fromGoogleTimes,

  googleTitle,
  seriesPatchFromGoogle,
  sourceSyncPatch,
  shouldApplyGoogleChange,
  stripGeneratedSuffix,
  syncWindow,
  toGoogleRecurrence,
  toGoogleTimes,
  type GoogleDateTime,
  type GoogleEvent,
  type SyncBranch,
} from "@/lib/google/mapping";
import { signalGoogleImport } from "./import-signal.server";
import { decryptConnectionKey } from "@/lib/google/crypto.server";
import { normalizeTimeZone, timeZoneAction } from "@/lib/google/timezone";
import * as google from "@/lib/google/api.server";
import { GoogleAuthError } from "@/lib/google/api.server";
import type { WeekdayCode } from "@/lib/family-data";
import {
  householdTimesheetsOn,
  openReconcileJob,
  runReconcileJob,
  shiftMemberIds,
  type AnyDb,
} from "@/lib/timesheets.server";

import { remoteMatchesDelivery, deliveryRemoteId, legacyMatchesBranch, uniqueLegacyBranch } from "@/lib/google/delivery";
import * as outbox from "@/lib/google/outbox.server";
import { assertGoogleSyncRunner, completeGoogleReconciliation, GoogleSyncLeaseLost, withGoogleSyncRunner } from "@/lib/google/runner.server";
type RunnerDb = Parameters<typeof withGoogleSyncRunner>[0];

type Admin = { from: (table: string) => any };

/**
 * Google inbound changes to an assigned caregiver shift reconcile timesheets
 * exactly like an in-app edit: a durable job is recorded before the mutation
 * and removed only after every editable sheet is updated; a failure leaves the
 * job pending for the hourly retry. Events with no caregiver assignment (or
 * households without Timesheets) skip straight to the mutation.
 */
async function withShiftReconcile(
  admin: Admin,
  familyId: string,
  beforeEventIds: string[],
  mutate: () => Promise<void>,
  afterEventIds: string[] = [],
): Promise<void> {
  const db = admin as unknown as AnyDb;
  if (!(await householdTimesheetsOn(familyId))) {
    await mutate();
    return;
  }
  const before = await shiftMemberIds(db, familyId, beforeEventIds);
  if (before.length === 0) {
    await mutate();
    return;
  }
  const jobId = await openReconcileJob(db, familyId, before);
  await mutate();
  const after = afterEventIds.length ? await shiftMemberIds(db, familyId, afterEventIds) : [];
  await runReconcileJob(db, familyId, jobId, [...new Set([...before, ...after])]);
}

/**
 * Household IANA timezone: recurring Google series are anchored to local time,
 * never to the Google account's display timezone.
 */
async function householdTimeZone(admin: Admin, familyId: string): Promise<string> {
  const { data } = await admin
    .from("families")
    .select("timezone")
    .eq("id", familyId)
    .maybeSingle();
  return normalizeTimeZone(data?.timezone as string | null);
}

async function householdIncludesGoogleEventInitials(
  admin: Admin,
  familyId: string,
): Promise<boolean> {
  const { data } = await admin
    .from("families")
    .select("include_google_event_initials")
    .eq("id", familyId)
    .maybeSingle();
  return data?.include_google_event_initials !== false;
}

/**
 * Keeps a connected calendar's Google timezone in step with the household.
 * App-created calendars are corrected in place; calendars the household does not
 * manage are only recorded so Settings can warn about the mismatch.
 */
async function reconcileSourceTimeZone(
  admin: Admin,
  conn: ConnectionContext,
  source: SourceRow,
  remote: { timeZone?: string | undefined },
): Promise<string | null> {
  const household = await householdTimeZone(admin, source.family_id);
  const action = timeZoneAction({
    householdTimeZone: household,
    googleTimeZone: remote.timeZone,
    appManaged: source.app_managed_calendar === true,
  });
  if (action.kind === "ok") return remote.timeZone ?? null;
  if (action.kind === "warn") return action.googleTimeZone;
  try {
    await google.setCalendarTimeZone(
      conn.connectionKey,
      source['external_calendar_id']!,
      action.timeZone,
    );
    return action.timeZone;
  } catch (error) {
    if (error instanceof GoogleAuthError) throw error;
    console.error("[google-sync] could not align calendar timezone", source.id, error);
    return remote.timeZone ?? null;
  }
}


export interface ConnectionContext {
  connectionId: string;
  familyId: string;
  connectionKey: string;
  accountEmail: string;
}

export interface SourceRow {
  id: string;
  family_id: string;
  name: string;
  external_calendar_id: string | null;
  is_main: boolean;
  google_sync_token: string | null;
  google_channel_id: string | null;
  google_channel_resource_id: string | null;
  sync_status?: string;
  sync_failure_count?: number;
  updated_at?: string;
  app_managed_calendar?: boolean;
  display_mode?: string;
}

interface EventRow {
  id: string;
  family_id: string;
  calendar_source_id: string | null;
  title: string;
  start_at: string;
  end_at: string;
  all_day: boolean;
  location: string | null;
  notes: string | null;
  event_type: string;
  recurrence_rule: string | null;
  recurrence_until: string | null;
  excluded_dates: string[] | null;
  updated_at: string;
  external_event_id?: string | null;
  external_recurring_event_id?: string | null;
  last_change_source?: string | null;
  event_members?: { family_member_id: string; weekdays: WeekdayCode[] | null }[];
}


interface LinkRow {
  id: string;
  event_id: string;
  calendar_source_id: string;
  google_event_id: string;
  google_recurring_event_id: string | null;
  /** Original start of the occurrence, for detached recurring exceptions. */
  google_original_start?: string | null;
  branch_key: string;
  google_etag: string | null;
  google_updated_at: string | null;
  last_source: "app" | "google";
  last_pushed_at: string | null;
}

/* ------------------------------------------------------------------ connection */

/** Returns the household's usable Google connection, or null when there is none. */
export async function getConnection(
  admin: Admin,
  familyId: string,
): Promise<ConnectionContext | null> {
  const { data } = await admin
    .from("google_connections")
    .select("id, family_id, account_email, status")
    .eq("family_id", familyId)
    .maybeSingle();
  if (!data || data.status !== "connected") return null;

  const { data: secret } = await admin
    .from("google_connection_secrets")
    .select("connection_key_ciphertext")
    .eq("connection_id", data.id)
    .maybeSingle();
  if (!secret) return null;

  return {
    connectionId: data.id,
    familyId: data.family_id,
    connectionKey: decryptConnectionKey(secret.connection_key_ciphertext),
    accountEmail: data.account_email,
  };
}

/** Marks the connection as needing a reconnect without touching local events. */
export async function markDisconnected(
  admin: Admin,
  familyId: string,
  reason: string,
): Promise<void> {
  await admin
    .from("google_connections")
    .update({ status: "disconnected", last_error: reason.slice(0, 500) })
    .eq("family_id", familyId);
}

async function googleSources(admin: Admin, familyId: string, includePaused = false): Promise<SourceRow[]> {
  let query = admin
    .from("calendar_sources")
    .select(
      "id, family_id, name, external_calendar_id, is_main, google_sync_token, google_channel_id, google_channel_resource_id, sync_status, sync_failure_count, app_managed_calendar, display_mode, calendar_kind, updated_at",
    )
    .eq("family_id", familyId)
    .eq("provider", "google")
    .not("external_calendar_id", "is", null)
    .order("sort_order", { ascending: true });
  if (!includePaused) query = query.eq("sync_status", "active");
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as SourceRow[];
}

/**
 * True when a link still points at an eligible active Google source *and* a
 * Google event that still exists.
 *
 * An unknown/transient answer counts as usable on purpose: keeping a link is
 * always safer than dropping it, because dropping it lets the push path create a
 * second copy of an event that was actually still there.
 */
async function linkIsUsable(
  conn: ConnectionContext,
  sources: SourceRow[],
  link: { calendar_source_id: string; google_event_id: string },
): Promise<boolean> {
  const source = sources.find((s) => s.id === link.calendar_source_id);
  if (!source?.['external_calendar_id']) return false;
  try {
    const state = await google.getEventState(
      conn.connectionKey,
      source['external_calendar_id'],
      link.google_event_id,
    );
    return state !== "missing";
  } catch (error) {
    if (error instanceof GoogleAuthError) throw error;
    console.error("[google-sync] link verification failed", link.google_event_id, error);
    return true;
  }
}

/**
 * Removes the links of one event whose calendar or Google event is gone, so the
 * normal push path can recreate it in the currently eligible target calendar.
 * Valid links are left untouched.
 */
async function pruneStaleLinks(
  admin: Admin,
  conn: ConnectionContext,
  familyId: string,
  sources: SourceRow[],
  eventId: string,
): Promise<{ remaining: number; pruned: number }> {
  const { data } = await admin
    .from("event_sync_links")
    .select("id, calendar_source_id, google_event_id, google_recurring_event_id, google_original_start")
    .eq("family_id", familyId)
    .eq("event_id", eventId);
  const links = (data ?? []) as {
    id: string;
    calendar_source_id: string;
    google_event_id: string;
    google_recurring_event_id?: string | null;
    google_original_start?: string | null;
  }[];
  let remaining = 0;
  let pruned = 0;
  for (const link of links) {
    // A detached recurring exception is anchored by recurring id + original
    // start, not by its instance id, so a re-keyed instance must never look
    // stale here: dropping the link would strand or duplicate the occurrence.
    if (isExceptionLink(link)) {
      remaining += 1;
      continue;
    }
    if (await linkIsUsable(conn, sources, link)) {
      remaining += 1;
      continue;
    }
    await admin.from("event_sync_links").delete().eq("id", link.id);
    pruned += 1;
  }
  return { remaining, pruned };
}

/**
 * Skip reasons that mean "this event was never meant to reach Google", as
 * opposed to a real outbound failure that must be surfaced and kept.
 */
export const BENIGN_PUSH_SKIPS = new Set([
  "no_google_calendar",
  "read_only_subscription",
  "google_owned_exception",
  "local_only_calendar",
  "event_not_found",
]);

/**
 * Leaves a breadcrumb when a push did not reach Google, so a silently unsynced
 * event is visible instead of invisible. Never throws: diagnostics must not
 * affect the local save.
 *
 * When the event has no event_sync_links row at all (the worst case: Google
 * never got the event, so there is nothing to annotate), the reason is kept on
 * the event's own calendar source, which the header sync chip already reads.
 */
async function recordPushDiagnostic(
  admin: Admin,
  familyId: string,
  eventId: string,
  reason: string,
): Promise<void> {
  console.warn("[google-sync] push not completed", eventId, reason);
  const detail = reason.slice(0, 400);
  try {
    const { data: links } = await admin
      .from("event_sync_links")
      .update({ sync_error: detail })
      .eq("family_id", familyId)
      .eq("event_id", eventId)
      .select("id");
    if ((links ?? []).length > 0) return;

    const { data: event } = await admin
      .from("events")
      .select("calendar_source_id")
      .eq("id", eventId)
      .maybeSingle();
    const sourceId = (event as { calendar_source_id: string | null } | null)?.calendar_source_id;
    if (!sourceId) return;
    await admin
      .from("calendar_sources")
      .update({
        // A temporary outbound API failure is not permanent calendar loss.
        ...(classifyGoogleFailure(Number(/\[(\d{3})\]/.exec(reason)?.[1] ?? 500), reason) === "calendar_unavailable" ? { sync_status: "needs_attention" } : {}),
        sync_error: `Event ${eventId} did not reach Google: ${detail}`.slice(0, 500),
      })
      .eq("family_id", familyId)
      .eq("id", sourceId);
  } catch (error) {
    console.error("[google-sync] diagnostic write failed", error);
  }
}


/**
 * Version of the body we send to Google. Bumped when the generated recurrence
 * metadata itself changes, so a one-time repatch can find pre-fix series.
 *
 * 2 = timed events carry household-local wall-clock times + IANA zone (DST-safe).
 */
export const SYNC_BODY_VERSION = 2;

/**
 * True when a healthy recurring timed event still carries pre-DST-fix Google
 * recurrence metadata and must be patched in place once.
 */
async function needsBodyRepatch(
  admin: Admin,
  familyId: string,
  event: { recurrence_rule: string | null; all_day: boolean },
  eventId: string,
): Promise<boolean> {
  const { data } = await admin
    .from("event_sync_links")
    .select("app_version")
    .eq("family_id", familyId)
    .eq("event_id", eventId)
    .lt("app_version", SYNC_BODY_VERSION);
  return ((data ?? []) as unknown[]).length > 0;
}

/**
 * True when an event still has live links for branch keys the current
 * representation no longer wants — the signature of an unfinished shared <->
 * per-person conversion. Those series are alive in Google, so link pruning
 * alone never sees them.
 */
async function hasObsoleteBranchLinks(
  admin: Admin,
  familyId: string,
  eventId: string,
): Promise<boolean> {
  const event = await loadEvent(admin, eventId);
  if (!event) return false;
  const participants = (event.event_members ?? []).map((m) => ({
    member_id: m.family_member_id,
    weekdays: m.weekdays,
  }));
  const branches = computeBranches({
    recurrence_rule: event.recurrence_rule,
    participants,
    member_ids: participants.map((p) => p.member_id),
  });
  const { data } = await admin
    .from("event_sync_links")
    .select("branch_key, google_recurring_event_id, google_original_start")
    .eq("family_id", familyId)
    .eq("event_id", eventId);
  const links = (data ?? []) as {
    branch_key: string;
    google_recurring_event_id: string | null;
    google_original_start: string | null;
  }[];
  return obsoleteBranchLinks(branches.map((b) => b.key), links).length > 0;
}

/**
 * True when a desired branch has no parent link at all — the signature of a
 * push whose Google write landed but whose link row never persisted.
 */
async function hasMissingBranchLinks(
  admin: Admin,
  familyId: string,
  eventId: string,
): Promise<boolean> {
  const event = await loadEvent(admin, eventId);
  if (!event) return false;
  const participants = (event.event_members ?? []).map((m) => ({
    member_id: m.family_member_id,
    weekdays: m.weekdays,
  }));
  const branches = computeBranches({
    recurrence_rule: event.recurrence_rule,
    participants,
    member_ids: participants.map((p) => p.member_id),
  });
  const { data } = await admin
    .from("event_sync_links")
    .select("branch_key, google_recurring_event_id, google_original_start")
    .eq("family_id", familyId)
    .eq("event_id", eventId);
  const links = (data ?? []) as {
    branch_key: string;
    google_recurring_event_id: string | null;
    google_original_start: string | null;
  }[];
  return missingBranchKeys(branches.map((b) => b.key), links).length > 0;
}

export interface StaleRecurringBranch {
  linkId: string;
  googleEventId: string;
  calendarId: string;
  reason: string;
  body: Record<string, unknown>;
}

/**
 * Collects the linked recurring timed branches whose live Google master still
 * carries stale time/recurrence metadata (fixed offsets, wrong timezone) even
 * though the link looks current. Classification is unchanged: the remote body is
 * compared against what `branchBody()` would send today, with one expanded
 * post-DST occurrence as the tie-breaker for an ambiguous body.
 */
async function staleRecurringBranches(
  admin: Admin,
  conn: ConnectionContext,
  familyId: string,
  sources: SourceRow[],
  eventId: string,
): Promise<StaleRecurringBranch[]> {
  const event = await loadEvent(admin, eventId);
  if (!event || !event.recurrence_rule || event.all_day) return [];

  const participants = (event.event_members ?? []).map((m) => ({
    member_id: m.family_member_id,
    weekdays: m.weekdays,
  }));
  const branches = computeBranches({
    recurrence_rule: event.recurrence_rule,
    participants,
    member_ids: participants.map((p) => p.member_id),
  });
  const { data } = await admin
    .from("event_sync_links")
    .select(
      "id, branch_key, google_event_id, calendar_source_id, google_recurring_event_id, google_original_start",
    )
    .eq("family_id", familyId)
    .eq("event_id", eventId);
  const links = (data ?? []) as (LinkRow & { id: string })[];
  const initials = await initialsFor(admin, familyId);
  const timeZone = await householdTimeZone(admin, familyId);
  const includeInitials = await householdIncludesGoogleEventInitials(admin, familyId);
  const stale: StaleRecurringBranch[] = [];

  for (const branch of branches) {
    const link = links.find((l) => l['branch_key'] === branch.key);
    if (!link || isExceptionLink(link)) continue;
    const source = sources.find((s) => s.id === link.calendar_source_id);
    if (!source?.['external_calendar_id']) continue;
    let remote: GoogleEvent;
    try {
      remote = await google.getEvent(
        conn.connectionKey,
        source['external_calendar_id'],
        link.google_event_id,
      );
    } catch {
      continue; // unreachable master is handled by the stale-link path
    }
    const body = branchBody(event, branch, initials, timeZone, includeInitials);
    const expected = body as {
      start?: GoogleDateTime;
      end?: GoogleDateTime;
      recurrence?: string[] | null;
    };
    const found = (reason: string) =>
      stale.push({
        linkId: link.id,
        googleEventId: link.google_event_id,
        calendarId: source['external_calendar_id']!,
        reason,
        body,
      });

    if (remoteRecurringBodyIsStale(expected, remote)) {
      found("master_body_differs_from_expected(start/end/timeZone/recurrence)");
      continue;
    }
    // The raw body can look right yet still expand with fixed-offset semantics
    // (offset-bearing dateTime, missing/non-IANA zone). In that case the truth is
    // one expanded occurrence after the next DST transition: if its local
    // wall-clock time drifted, the master is repatched in place.
    if (remoteRecurringTimesAreAmbiguous(remote)) {
      try {
        const probeMin = new Date(Date.now()).toISOString();
        const probeMax = new Date(Date.now() + 120 * 24 * 60 * 60 * 1000).toISOString();
        const instances = await google.listInstances(
          conn.connectionKey,
          source['external_calendar_id'],
          link.google_event_id,
          probeMin,
          probeMax,
        );
        for (const instance of instances) {
          if (instance.status === "cancelled") continue;
          if (occurrenceWallClockDrifted(expected.start?.dateTime, instance.start, timeZone)) {
            found("expanded_occurrence_local_wall_clock_drifted");
            break;
          }
        }
      } catch {
        // probe failures never force a repatch
      }
    }
  }
  return stale;
}

/** Writable Google event fields carried over verbatim by a DST full update. */
const DST_PRESERVED_FIELDS = [
  "summary",
  "description",
  "location",
  "reminders",
  "visibility",
  "transparency",
  "attendees",
  "extendedProperties",
  "colorId",
  "status",
  "guestsCanInviteOthers",
  "guestsCanModify",
  "guestsCanSeeOtherGuests",
  "anyoneCanAddSelf",
  "attachments",
  "conferenceData",
  "source",
  "eventType",
  "sequence",
] as const;

/**
 * Builds a full writable event body for the DST repair PUT: existing writable
 * metadata from the live master is preserved and only start/end/recurrence are
 * overwritten with the already-generated DST-safe values.
 */
export function dstFullUpdateBody(
  remote: Record<string, unknown>,
  repair: Record<string, unknown>,
): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  for (const field of DST_PRESERVED_FIELDS) {
    if (remote[field] !== undefined && remote[field] !== null) body[field] = remote[field];
  }
  body["start"] = repair["start"];
  body["end"] = repair["end"];
  if (repair["recurrence"] !== undefined) body["recurrence"] = repair["recurrence"];
  return body;
}

/**
 * Executes the already-generated repair body against the SAME Google master for
 * every stale branch: a full PUT update on the existing `google_event_id` (a
 * PATCH can be a semantic no-op for these equivalent-instant bodies), so the
 * local event id, the link id and the Google master id are all preserved and no
 * replacement series is ever created. A healthy master is never repaired again.
 */
export async function repairStaleRecurringBodies(
  admin: Admin,
  conn: ConnectionContext,
  familyId: string,
  sources: SourceRow[],
  eventId: string,
): Promise<{ repaired: number; failed: number }> {
  const stale = await staleRecurringBranches(admin, conn, familyId, sources, eventId);
  let repaired = 0;
  let failed = 0;

  for (const branch of stale) {
    try {
      const remote = await google.getEventRaw(
        conn.connectionKey,
        branch.calendarId,
        branch.googleEventId,
      );
      const saved = await google.updateEvent(
        conn.connectionKey,
        branch.calendarId,
        branch.googleEventId,
        dstFullUpdateBody(remote, branch.body),
      );
      await admin
        .from("event_sync_links")
        .update({
          google_etag: saved.etag ?? null,
          google_updated_at: saved.updated ?? null,
          last_source: "app",
          last_pushed_at: new Date().toISOString(),
          app_version: SYNC_BODY_VERSION,
          sync_error: null,
          dst_repair: {
            attempted: true,
            method: "update",
            success: true,
            error: null,
            updated: saved.updated ?? null,
            etag: saved.etag ?? null,
            reason: branch.reason,
            at: new Date().toISOString(),
          },
        })
        .eq("id", branch.linkId);
      repaired += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : "unknown_error";
      console.error("[google-sync] DST repair write failed", branch.googleEventId, message);
      failed += 1;
      // Never mark a failed repair as complete: the link keeps its old version
      // so the next reconcile classifies it STALE again and retries.
      await admin
        .from("event_sync_links")
        .update({
          sync_error: `dst_repair_failed: ${message}`.slice(0, 500),
          dst_repair: {
            attempted: true,
            method: "update",
            success: false,
            error: message.slice(0, 500),
            updated: null,
            etag: null,
            reason: branch.reason,
            at: new Date().toISOString(),
          },
        })
        .eq("id", branch.linkId);
    }
  }
  return { repaired, failed };
}



/** Wraps sync work so an expired/revoked Google grant degrades gracefully. */
async function guard<T>(
  admin: Admin,
  familyId: string,
  work: () => Promise<T>,
): Promise<T | { skipped: string; retryable?: true; calendarUnavailable?: true }> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof GoogleAuthError) {
      await markDisconnected(admin, familyId, error.message);
      return { skipped: "google_disconnected" };
    }
    if (error instanceof outbox.GoogleDeliveryPending) return { skipped: "delivery_pending" };
    if (error instanceof Error && error.name === "GoogleRetryableError") return { skipped: error.message, retryable: true };
    if (error instanceof google.GoogleCalendarUnavailableError) return { skipped: error.message, calendarUnavailable: true };
    console.error("[google-sync] failed", error);
    return { skipped: error instanceof Error ? error.message : "unknown_error" };
  }
}

/* ------------------------------------------------------------- app -> google */

async function loadEvent(admin: Admin, eventId: string): Promise<EventRow | null> {
  const { data } = await admin
    .from("events")
    .select("*, event_members(family_member_id, weekdays)")
    .eq("id", eventId)
    .throwOnError().maybeSingle();
  return (data as EventRow) ?? null;
}

/** Ids of this household's read-only subscription calendars (Apple/iCloud ICS). */
export async function subscriptionSourceIds(admin: Admin, familyId: string): Promise<Set<string>> {
  const { data } = await admin
    .from("calendar_sources")
    .select("id")
    .eq("family_id", familyId)
    .eq("provider", "ics");
  return new Set(((data ?? []) as { id: string }[]).map((s) => s.id));
}

/** True when an event belongs to a read-only subscription calendar. */
async function isSubscriptionSourced(
  admin: Admin,
  calendarSourceId: string | null | undefined,
): Promise<boolean> {
  if (!calendarSourceId) return false;
  const { data } = await admin
    .from("calendar_sources")
    .select("provider")
    .eq("id", calendarSourceId)
    .maybeSingle();
  return (data as { provider?: string } | null)?.provider === "ics";
}

/**
 * True when an event belongs to a user-created OFC calendar. These are
 * local-only until an explicit Google connection exists, so outbound sync
 * must skip them rather than falling back to the main Google calendar.
 * Distinguished by the stored calendar_kind, never by name.
 */
async function isLocalOnlySourced(
  admin: Admin,
  calendarSourceId: string | null | undefined,
): Promise<boolean> {
  if (!calendarSourceId) return false;
  const { data } = await admin
    .from("calendar_sources")
    .select("provider, calendar_kind")
    .eq("id", calendarSourceId)
    .maybeSingle();
  const row = data as { provider?: string; calendar_kind?: string } | null;
  return row?.provider === "local" && row?.calendar_kind === "custom";
}


export async function initialsFor(admin: Admin, familyId: string): Promise<Map<string, string>> {
  const { data } = await admin
    .from("family_members")
    .select("id, initial, sort_order")
    .eq("family_id", familyId)
    .order("sort_order", { ascending: true });
  return new Map(((data ?? []) as { id: string; initial: string }[]).map((m) => [m.id, m.initial]));
}

function branchInitials(branch: SyncBranch, initials: Map<string, string>): string[] {
  return branch.memberIds.map((id) => initials.get(id)).filter((v): v is string => Boolean(v));
}

function branchBody(
  event: EventRow,
  branch: SyncBranch,
  initials: Map<string, string>,
  timeZone: string,
  includeInitials = true,
): Record<string, unknown> {
  // each branch is anchored to its own first matching weekday so Google does
  // not also emit it on the shared series' start weekday
  // a shared branch inherits the rule's own BYDAY, so a start weekday that is no
  // longer active never leaks out as an extra Google occurrence
  const pushWeekdays = branchPushWeekdays(branch.weekdays, event.recurrence_rule);
  const anchored = branchAnchoredTimes(
    event.start_at,
    event.end_at,
    pushWeekdays,
    event.all_day ? null : timeZone,
  );

  const times = toGoogleTimes(anchored.startAt, anchored.endAt, event.all_day, timeZone);

  const recurrence = toGoogleRecurrence(
    event.recurrence_rule,
    pushWeekdays,
    event.recurrence_until,
    event.excluded_dates ?? [],
    event.all_day ? null : { startAt: anchored.startAt, timeZone },
  );
  return {
    // Deterministic app-origin marker: Google echoes this back on the inbound
    // pass, so a brand-new Google event created by this app is reconciled onto
    // the originating app event instead of being imported as a second copy.
    extendedProperties: {
      private: {
        ofc_event_id: event.id,
        ofc_family_id: event.family_id,
        // Per-branch identity lets a retry find the exact series an uncertain
        // first insert may already have created, instead of inserting a copy.
        ofc_branch_key: branch.key,
        ofc_source_id: event.calendar_source_id ?? "",
      },
    },
    summary: googleTitle(event.title, branchInitials(branch, initials), includeInitials),
    description: event.notes ?? "",
    location: event.location ?? "",
    start: times.start,
    end: times.end,
    ...(recurrence ? { recurrence } : { recurrence: null }),
  };
}

/**
 * Pushes one app event to Google as one Google series per participation branch.
 *
 * "School" with Bailey Mon–Thu and Ellison Tue–Thu becomes `School - B` on
 * Mondays and `School - B & E` on Tue–Thu, both linked back to the same app
 * event through `branch_key`.
 */
export async function pushEvent(
  admin: Admin,
  familyId: string,
  eventId: string,
  operation?: outbox.OutboxRow,
): Promise<{ pushed?: number; skipped?: string; pending?: true }> {
  const result = await guard(admin, familyId, async () => {
    const { data: pending, error: pendingError } = await admin.from("google_sync_outbox").select("*")
      .eq("family_id", familyId).eq("op_key", `push:${eventId}`).maybeSingle();
    if (pendingError) throw pendingError;
    const umbrella = pending as outbox.OutboxRow | null;
    const event = await loadEvent(admin, eventId);
    if (!event || event.family_id !== familyId) return { skipped: "event_not_found" };

    // Events imported from a read-only Apple/iCloud subscription are inbound
    // only. Pushing one to Google would land it back in Apple through the
    // user's Google subscription, producing a second copy of the same source
    // event in a different calendar colour.
    if (await isSubscriptionSourced(admin, event.calendar_source_id)) {
      return { skipped: "read_only_subscription" };
    }

    // Events on a user-created OFC calendar (provider "local",
    // calendar_kind "custom") are local-only: they must never fall back to
    // the main Google calendar. The household Family calendar
    // (household_default / legacy_internal) keeps that fallback, and events
    // assigned directly to a Google source sync to that source.
    if (await isLocalOnlySourced(admin, event.calendar_source_id)) {
      return { skipped: "local_only_calendar" };
    }


    // A detached instance that came *from* Google already exists there as an
    // exception of its parent series. Creating it again would produce a second,
    // standalone Google event for the same occurrence, so an untouched
    // Google-origin exception is never pushed outbound. A genuine later local
    // edit flips last_change_source back to "app" and pushes normally.
    if (event.external_recurring_event_id && (event.last_change_source ?? "app") === "google") {
      const { data: ownLinks } = await admin
        .from("event_sync_links")
        .select("id")
        .eq("family_id", familyId)
        .eq("event_id", eventId);
      if ((ownLinks ?? []).length === 0) return { skipped: "google_owned_exception" };
    }


    // Delivery uses configured destinations even while their diagnostic is needs_attention.
    const { data: sourceRows, error: sourceError } = await admin.from("calendar_sources").select("*")
      .eq("family_id", familyId).eq("provider", "google").not("external_calendar_id", "is", null);
    if (sourceError) throw sourceError;
    const sources = (sourceRows ?? []) as SourceRow[];
    if (sources.length === 0) return { skipped: "no_google_calendar" };
    // Events on a Google source sync to that source. Family (and other
    // non-Google) events go only to the explicitly designated main Google
    // calendar. calendar_kind is not used here: connected Google sources are
    // stored as "custom" too, so filtering on it hid the real main calendar.
    const target =
      sources.find((s) => s.id === event.calendar_source_id) ??
      sources.find((s) => s.is_main);
    if (!target) return { skipped: "local_only_calendar" };

    const conn = await getConnection(admin, familyId);
    if (!conn) return { skipped: "not_connected" };
    const initials = await initialsFor(admin, familyId);
    const includeInitials = await householdIncludesGoogleEventInitials(admin, familyId);
    const participants = (event.event_members ?? []).map((m) => ({
      member_id: m.family_member_id,
      weekdays: m.weekdays,
    }));
    const branches = computeBranches({
      recurrence_rule: event.recurrence_rule,
      participants,
      member_ids: participants.map((p) => p.member_id),
    });

    const { data: linkRows } = await admin
      .from("event_sync_links")
      .select("*")
      .eq("event_id", eventId).eq("family_id", familyId).throwOnError();
    const allLinks = (linkRows ?? []) as LinkRow[];

    // Obsolete branch series are removed BEFORE the desired ones are written.
    // The save path is time-limited, so doing it the other way round can leave a
    // live stale series behind (shared <-> per-person conversions), which later
    // reconciliation would then treat as healthy.
    const obsolete = obsoleteBranchLinks(
      branches.map((b) => b.key),
      allLinks,
    );
    // Retire obsolete branch/create retries only after the corresponding remote
    // identity is positively absent; a parent/sibling success is not sufficient.
    const { data: oldOps, error: oldOpsError } = await admin.from("google_sync_outbox").select("*")
      .eq("family_id", familyId).eq("event_id", eventId).in("status", ["pending", "needs_attention"]);
    if (oldOpsError) throw oldOpsError;
    for (const old of (oldOps ?? []) as outbox.OutboxRow[]) {
      if (!old.calendar_source_id || old.kind === "delete") continue;
      if (branches.some((branch) => old.calendar_source_id === target.id && old.payload["branch_key"] === branch.key)) continue;
      const calendarId = old.payload["external_calendar_id"];
      if (typeof calendarId !== "string" || !old.google_event_id) continue;
      const state = await google.getEventState(conn.connectionKey, calendarId, old.google_event_id);
      if (state !== "live") await outbox.acknowledgeVersion(admin, old);
    }
    for (const stale of obsolete) {
      if (operation && operation.calendar_source_id) continue;
      const source = sources.find((candidate) => candidate.id === stale.calendar_source_id);
      if (!source?.['external_calendar_id']) throw new Error("Obsolete branch destination is unknown");
      await outbox.enqueueOutbox(admin, familyId, {
        opKey: `delete:${source.id}:${stale.google_event_id}`, kind: "delete", eventId,
        calendarSourceId: source.id, googleEventId: stale.google_event_id,
        payload: { external_calendar_id: source['external_calendar_id'], branch_key: stale['branch_key'], committed: true, obsolete: true },
      });
      const { data: deletion, error: deletionError } = await admin.from("google_sync_outbox").select("*")
        .eq("family_id", familyId).eq("op_key", `delete:${source.id}:${stale.google_event_id}`).single();
      if (deletionError) throw deletionError;
      const deleted = await pushEventDeletionResolved(admin, familyId, [{
        google_event_id: stale.google_event_id, external_calendar_id: source['external_calendar_id'],
        calendar_source_id: source.id, event_id: eventId, local_delete: false, branch_key: stale.branch_key,
      }]);
      if (deleted.skipped === "delivery_pending") throw new outbox.GoogleDeliveryPending("Obsolete deletion is pending");
      if (!deleted.ok) throw new Error(deleted.skipped ?? "Obsolete deletion unconfirmed");
      await outbox.acknowledgeVersion(admin, deletion);
    }
    const obsoleteIds = new Set(obsolete.map((l) => l.id));
    const links = allLinks.filter((l) => !obsoleteIds.has(l.id));

    const timeZone = await householdTimeZone(admin, familyId);
    let pushed = 0;
    const required = operation?.calendar_source_id
      ? branches.filter((branch) => operation.calendar_source_id === target.id && operation.payload['branch_key'] === branch.key && operation.payload['external_calendar_id'] === target.external_calendar_id)
      : branches;
    if (operation?.calendar_source_id && required.length !== 1) throw new Error("Stored operation no longer identifies a desired destination branch");
    for (const branch of required) {
      const calendarId = target['external_calendar_id'];
      if (!calendarId) throw new Error("Missing Google destination");
      const body = branchBody(event, branch, initials, timeZone, includeInitials);
      const props = (body["extendedProperties"] as { private: Record<string, string> }).private;
      props['ofc_source_id'] = target.id;
      const link = links.find((l) => l['branch_key'] === branch.key);
      // Google move preserves private markers until PATCH. A retry may find the
      // move already completed while the durable link still names its origin.
      const hasVerifiedMoveOrigin = (remote: GoogleEvent) => {
        const marker = remote.extendedProperties?.private;
        return Boolean(link && link.calendar_source_id !== target.id
          && remote.id === link.google_event_id && remote.status !== "cancelled"
          && marker?.['ofc_event_id'] === eventId && marker['ofc_family_id'] === familyId
          && marker['ofc_branch_key'] === branch.key && marker['ofc_source_id'] === link.calendar_source_id);
      };
      const claim = await outbox.claimCreateIntent(admin, familyId, {
        eventId, branchKey: branch.key, calendarSourceId: target.id, externalCalendarId: calendarId, body,
      });
      if (claim.state === "held") throw new outbox.GoogleDeliveryPending("Google branch delivery is already in flight");
      const deliveryKey = outbox.createIntentKey(eventId, branch.key, target.id);
      try {
      let saved: GoogleEvent;
      let remoteId: string | null = link?.google_event_id ?? null;
      let legacyAdoption = false;
      if (link && link.calendar_source_id !== target.id) {
        const from = sources.find((source) => source.id === link.calendar_source_id);
        if (!from?.['external_calendar_id']) throw new Error("Move origin destination is unknown");
        const targetState = await google.getEventState(conn.connectionKey, calendarId, link.google_event_id);
        if (targetState === "missing") {
          await outbox.assertDeliveryLease(admin, familyId, deliveryKey, claim);
          await google.moveEvent(conn.connectionKey, from['external_calendar_id'], link.google_event_id, calendarId);
        }
      }
      if (remoteId) {
        const state = await google.getEventState(conn.connectionKey, calendarId, remoteId);
        if (state !== "live") remoteId = null;
      }
      if (!remoteId) {
        // Always reconcile before insert, including resolved/stale claims and lost links.
        const matches = await google.findEventsByPrivateProperties(conn.connectionKey, calendarId, {
          ofc_event_id: event.id, ofc_family_id: familyId, ofc_branch_key: branch.key,
        });
        if (matches.length > 1) throw new Error("Ambiguous Google branch identity; insertion withheld");
        const match = matches[0];
        if (match) {
          const sourceMarker = match.extendedProperties?.private?.['ofc_source_id'];
          if (sourceMarker && sourceMarker !== target.id && !hasVerifiedMoveOrigin(match)) throw new Error("Remote source marker mismatch");
          remoteId = match.id;
        } else {
          const legacyMatches = (await google.findEventsByPrivateProperties(conn.connectionKey, calendarId, {
            ofc_event_id: event.id, ofc_family_id: familyId,
          })).filter((candidate) => candidate.extendedProperties?.private?.['ofc_branch_key'] === undefined);
          const legacyId = uniqueLegacyBranch(legacyMatches, body);
          if (legacyId) {
            remoteId = legacyId;
            legacyAdoption = true;
          } else {
          const { data: legacyIntent, error: legacyReadError } = await admin.from("google_sync_outbox").select("status")
            .eq("family_id", familyId).eq("op_key", outbox.createIntentKey(eventId, branch.key)).maybeSingle();
          if (legacyReadError) throw legacyReadError;
          if (legacyIntent && legacyIntent.status !== "synced") throw new Error("Legacy uncertain create has no verified remote match; insertion withheld for review");
          // A deterministic generation id also fences expired workers and delayed insert responses.
          const { data: priorDelivery, error: priorError } = await admin.from("google_sync_outbox").select("google_event_id")
            .eq("family_id", familyId).eq("op_key", deliveryKey).single();
          if (priorError) throw priorError;
          const id = await deliveryRemoteId(`${familyId}:${deliveryKey}:${link?.google_event_id ?? priorDelivery?.google_event_id ?? "first"}`);
          const state = await google.getEventState(conn.connectionKey, calendarId, id);
          if (state === "cancelled") throw new Error("Create generation is cancelled; manual review required");
          if (state === "live") remoteId = id;
          else {
            try {
              await outbox.assertDeliveryLease(admin, familyId, deliveryKey, claim);
              remoteId = (await google.insertEvent(conn.connectionKey, calendarId, { ...body, id })).id; }
            catch (error) {
              // Timeout/conflict never authorizes a second insertion in this request.
              if (await google.getEventState(conn.connectionKey, calendarId, id) !== "live") throw error;
              remoteId = id;
            }
          }
          }
        }
      }
      if (!remoteId) throw new Error("Google create identity was not confirmed");
      const remoteBefore = await google.getEvent(conn.connectionKey, calendarId, remoteId);
      const marker = remoteBefore.extendedProperties?.private;
      if (remoteBefore.status === "cancelled" || (marker?.['ofc_event_id'] && marker['ofc_event_id'] !== eventId) || (marker?.['ofc_family_id'] && marker['ofc_family_id'] !== familyId) || (marker?.['ofc_branch_key'] !== undefined && marker['ofc_branch_key'] !== branch.key) || (marker?.['ofc_source_id'] && marker['ofc_source_id'] !== target.id && !hasVerifiedMoveOrigin(remoteBefore))) throw new Error("Remote identity is not the intended live branch");
      if (legacyAdoption && !legacyMatchesBranch(remoteBefore, body)) throw new Error("Legacy branch identity changed before adoption");
      if (!link && !legacyAdoption && (!marker || marker['ofc_event_id'] !== eventId || marker['ofc_family_id'] !== familyId || marker['ofc_branch_key'] !== branch.key)) throw new Error("Unlinked remote adoption lacks exact identity");
      const patchBody = link && (isExceptionLink(link) || isInstanceEventId(link.google_event_id))
        ? Object.fromEntries(Object.entries(body).filter(([key]) => key !== "recurrence")) : body;
      // Adopted creates are updated to the latest desired body, not merely linked.
      await outbox.assertDeliveryLease(admin, familyId, deliveryKey, claim);
      if (!remoteBefore.etag) throw new Error("Remote version unavailable; update withheld");
      await google.patchEvent(conn.connectionKey, calendarId, remoteId, patchBody, remoteBefore.etag);
      saved = await google.getEvent(conn.connectionKey, calendarId, remoteId);
      if (!remoteMatchesDelivery(saved, patchBody, remoteId)) throw new Error("Remote desired body was not verified");
      const current = await loadEvent(admin, eventId);
      if (!current || current.updated_at !== event.updated_at || JSON.stringify(current.event_members) !== JSON.stringify(event.event_members)) throw new Error("Local event changed during Google delivery");
      const { error: linkError } = await admin.from("event_sync_links").upsert(
        {
          family_id: familyId,
          event_id: eventId,
          calendar_source_id: target.id,
          google_event_id: saved.id,
          google_recurring_event_id: saved.recurringEventId ?? null,
          branch_key: branch.key,
          google_etag: saved.etag ?? null,
          google_updated_at: saved.updated ?? null,
          last_source: "app",
          last_pushed_at: new Date().toISOString(),
          app_version: SYNC_BODY_VERSION,
          sync_error: null,

        },
        { onConflict: "event_id,branch_key" },
      );
      // A Google write that lands without its link row is the worst outcome:
      // inbound sync later imports the orphaned series as a standalone event.
      // Surface it instead of silently reporting a successful push.
      if (linkError) {
        console.error("[google-sync] branch link upsert failed", eventId, branch.key, linkError);
        throw new Error(
          `event_sync_links upsert failed for branch "${branch.key}": ${linkError.message ?? String(linkError)}`,
        );
      }
      await outbox.finishDelivery(admin, familyId, deliveryKey, claim, saved.id, null);
      // Legacy create retries are resolved only by this exact verified branch.
      const { data: legacy, error: legacyError } = await admin.from("google_sync_outbox").select("*")
        .eq("family_id", familyId).eq("op_key", outbox.createIntentKey(eventId, branch.key)).maybeSingle();
      if (legacyError) throw legacyError;
      if (legacy && legacy.calendar_source_id === target.id && legacy.payload["external_calendar_id"] === calendarId) await outbox.acknowledgeVersion(admin, legacy);
      pushed += 1;
      } catch (error) {
        await outbox.finishDelivery(admin, familyId, deliveryKey, claim, null, (error instanceof Error ? error.message : "Delivery uncertain").slice(0, 500));
        throw error;
      }
    }
    if (!operation?.calendar_source_id && pushed === branches.length && umbrella) await outbox.acknowledgeVersion(admin, umbrella);
    const { data: unfinished, error: unfinishedError } = await admin.from("google_sync_outbox").select("id")
      .eq("family_id", familyId).eq("event_id", eventId).in("status", ["pending", "needs_attention"]).limit(1);
    if (unfinishedError) throw unfinishedError;
    if (unfinished?.length && !operation?.calendar_source_id) throw new Error("Required Google operations remain unverified");

    // Event delivery is not an account-wide reconciliation.
    return { pushed };
  });
  const outcome = result as { pushed?: number; skipped?: string };
  if (outcome.skipped === "delivery_pending") return { pending: true };
  // Benign skips ("nothing to mirror") are not failures: recording them would
  // flag a perfectly healthy calendar as needing attention.
  if (outcome.skipped && !BENIGN_PUSH_SKIPS.has(outcome.skipped)) {
    await recordPushDiagnostic(admin, familyId, eventId, outcome.skipped);
    // The committed umbrella/branch intent already exists; never replace it after failure.

  }
  return outcome;
}

/** Missing local events retire pushes only when no remote branch remains. */
export async function verifyMissingEventDelivery(admin: Admin, familyId: string, row: outbox.OutboxRow): Promise<void> {
  if (!row.event_id || !["create", "update"].includes(row.kind)) throw new Error("Missing event operation is not a push");
  if (!row.calendar_source_id) {
    if (row.google_event_id || row.op_key !== `push:${row.event_id}`) throw new Error("Unknown missing-event delivery identity");
    return; // Umbrella requests have no independent remote side effect.
  }
  const calendarId = row.payload['external_calendar_id'];
  const branchKey = row.payload['branch_key'];
  if (typeof calendarId !== "string" || !calendarId || typeof branchKey !== "string") throw new Error("Missing-event destination is unknown");
  const conn = await getConnection(admin, familyId);
  if (!conn) throw new Error("Missing-event delivery requires a connected Google account");
  const { data: source, error } = await admin.from("calendar_sources").select("external_calendar_id")
    .eq("family_id", familyId).eq("id", row.calendar_source_id).eq("provider", "google").single();
  if (error) throw error;
  if (source?.external_calendar_id !== calendarId) throw new Error("Missing-event destination changed");
  if (row.google_event_id && await google.getEventState(conn.connectionKey, calendarId, row.google_event_id) === "live") throw new Error("Deleted event still has a remote delivery; cleanup required");
  const generationId = await deliveryRemoteId(`${familyId}:${row.op_key}:${row.google_event_id ?? "first"}`);
  if (await google.getEventState(conn.connectionKey, calendarId, generationId) === "live") throw new Error("Deleted event has an uncertain remote create; cleanup required");
  // Also find successful creates whose response/remote ID was never saved.
  const matches = await google.findEventsByPrivateProperties(conn.connectionKey, calendarId, {
    ofc_event_id: row.event_id, ofc_family_id: familyId, ofc_branch_key: branchKey,
  });
  if (matches.length) throw new Error("Deleted event still has a remote delivery; cleanup required");
}

/**
 * Persists the exact remote deletion intent — destination calendar, Google
 * event id and source identity — before any local event or link row may
 * disappear. Idempotent on the per-link op key, so both the delete path and
 * the push path can record it safely.
 */
export async function pushEventDeletion(
  admin: Admin, familyId: string,
  links: { google_event_id: string; calendar_source_id: string }[],
): Promise<{ ok?: true; skipped?: string }> {
  if (!links.length) return { skipped: "not_linked" };
  for (const link of links) {
    const key = `delete:${link.calendar_source_id}:${link.google_event_id}`;
    const { data: row, error } = await admin.from("google_sync_outbox").select("*")
      .eq("family_id", familyId).eq("op_key", key).single();
    if (error) throw error;
    if (!row || row.payload['committed'] !== true || !row.payload['external_calendar_id']) throw new Error("Deletion intent is not transactionally committed");
    const outcome = await pushEventDeletionResolved(admin, familyId, [{
      google_event_id: link.google_event_id, external_calendar_id: row.payload['external_calendar_id'],
      calendar_source_id: link.calendar_source_id, event_id: row.event_id, local_delete: true,
    }]);
    if (!outcome.ok) {
      await outbox.setOutboxStatusByKey(admin, familyId, key, outcome.retryable || outcome.skipped === "delivery_pending" ? "pending" : "needs_attention", outcome.skipped ?? "Deletion uncertain");
      await admin.from("calendar_sources").update({ ...(outcome.calendarUnavailable ? { sync_status: "needs_attention" } : {}), sync_error: outcome.skipped })
        .eq("family_id", familyId).eq("id", link.calendar_source_id).throwOnError();
      return outcome;
    }
    await outbox.acknowledgeVersion(admin, row);
  }
  return { ok: true };
}

/**
 * Retries a stored deletion against its explicitly recorded destination
 * identity, independent of which sources are currently eligible for sync.
 * Used by outbox replay after the local rows are gone. The API verifies remote
 * absence and calendar access before returning; ambiguous missing responses,
 * not_connected, timeouts and unknown results remain unresolved.
 */
export async function pushEventDeletionResolved(
  admin: Admin,
  familyId: string,
  ops: { google_event_id: string; external_calendar_id: string; calendar_source_id: string; event_id: string | null; local_delete: boolean; branch_key?: string }[],
): Promise<{ ok?: true; skipped?: string; retryable?: true; calendarUnavailable?: true }> {
  if (ops.length === 0) return { skipped: "not_linked" };
  return guard(admin, familyId, async () => {
    const conn = await getConnection(admin, familyId);
    if (!conn) return { skipped: "not_connected" };
    for (const op of ops) {
      const { data: source, error } = await admin.from("calendar_sources").select("external_calendar_id")
        .eq("id", op.calendar_source_id).eq("family_id", familyId).eq("provider", "google").single();
      if (error) throw error;
      if (source?.['external_calendar_id'] !== op['external_calendar_id']) throw new Error("Stored deletion destination no longer matches source");
      if (op['local_delete']) {
        if (!op.event_id) throw new Error("Local deletion identity missing");
        const { data: live, error: liveError } = await admin.from("events").select("id").eq("id", op.event_id).eq("family_id", familyId).maybeSingle();
        if (liveError) throw liveError;
        if (live) throw new Error("Local deletion has not committed");
      } else {
        if (!op.event_id) throw new Error("Obsolete branch local identity missing");
        if (op.branch_key === undefined) throw new Error("Obsolete branch key missing; deletion withheld");
        const claim = await outbox.claimCreateIntent(admin, familyId, {
          eventId: op.event_id, branchKey: op.branch_key, calendarSourceId: op.calendar_source_id,
          externalCalendarId: op.external_calendar_id, body: {}, deleting: true,
        });
        if (claim.state === "held") throw new outbox.GoogleDeliveryPending("Branch restoration or deletion is already in flight");
        const key = outbox.createIntentKey(op.event_id, op.branch_key, op.calendar_source_id);
        let deletionFinished = false;
        try {
        const local = await loadEvent(admin, op.event_id);
        if (!local || local.family_id !== familyId) throw new Error("Obsolete branch cannot be verified against local event");
        const members = (local.event_members ?? []).map((member) => ({ member_id: member.family_member_id, weekdays: member.weekdays }));
        const desired = computeBranches({ recurrence_rule: local.recurrence_rule, participants: members, member_ids: members.map((member) => member.member_id) });
        if (desired.some((branch) => branch.key === op.branch_key)) {
          // Cancel only after this branch's current remote delivery was verified.
          const { data: link, error: linkError } = await admin.from("event_sync_links").select("google_event_id, last_source, sync_error")
            .eq("family_id", familyId).eq("event_id", op.event_id).eq("calendar_source_id", op.calendar_source_id).eq("branch_key", op.branch_key).maybeSingle();
          if (linkError) throw linkError;
          if (!link || link.last_source !== "app" || link.sync_error) throw new Error("Desired branch requires restoration before deletion intent can retire");
          const branch = desired.find((candidate) => candidate.key === op.branch_key);
          if (!branch) throw new Error("Desired branch disappeared");
          const body = branchBody(local, branch, await initialsFor(admin, familyId), await householdTimeZone(admin, familyId), await householdIncludesGoogleEventInitials(admin, familyId));
          (body['extendedProperties'] as { private: Record<string, string> }).private['ofc_source_id'] = op.calendar_source_id;
          if (!remoteMatchesDelivery(await google.getEvent(conn.connectionKey, op.external_calendar_id, link.google_event_id), body, link.google_event_id)) throw new Error("Desired branch requires verified restoration before deletion intent can retire");
          await outbox.finishDelivery(admin, familyId, key, claim, link.google_event_id, null);
          continue;
        }
        await outbox.assertDeliveryLease(admin, familyId, key, claim);
        await google.deleteEvent(conn.connectionKey, op.external_calendar_id, op.google_event_id);
        // Completion atomically checks the event/member operation version. Any
        // reversal stays unsynced and queues the normal idempotent restoration.
        deletionFinished = true;
        await outbox.finishBranchDeletion(admin, familyId, key, claim, op.google_event_id);
        continue;
        } catch (error) {
          if (!deletionFinished) await outbox.finishDelivery(admin, familyId, key, claim, null, (error instanceof Error ? error.message : "Deletion uncertain").slice(0, 500));
          throw error;
        }
      }
      await google.deleteEvent(conn.connectionKey, op['external_calendar_id'], op.google_event_id);
    }
    return { ok: true as const };
  });
}

/** Reads the links for an event before it is deleted locally. */
export async function linksForEvent(
  admin: Admin,
  eventId: string,
): Promise<{ google_event_id: string; calendar_source_id: string }[]> {
  const { data } = await admin
    .from("event_sync_links")
    .select("google_event_id, calendar_source_id")
    .eq("event_id", eventId).throwOnError();
  return data ?? [];
}

/* ------------------------------------------------------------- google -> app */

function dayOf(value: string | null | undefined): string | null {
  return value ? value.slice(0, 10) : null;
}

async function addExcludedDate(admin: Admin, familyId: string, eventId: string, day: string): Promise<void> {
  const { error } = await (admin as unknown as AnyDb).rpc("merge_event_exclusions_atomic", {
    _family: familyId, _event: eventId, _dates: [day], _source: "google",
  });
  if (error) throw error;
}

/**
 * Applies one Google event to the app.
 *
 * Instance-level changes become an occurrence exception (excluded date on the
 * series + a detached one-off event), exactly like the app's own
 * "this event only" edit. Series-level changes update the matching branch only.
 */
export async function applyGoogleEvent(
  admin: Admin,
  conn: ConnectionContext,
  source: SourceRow,
  g: GoogleEvent,
  initials: Map<string, string>,
): Promise<void> {
  const familyId = source.family_id;
  const { data: linkRows } = await admin
    .from("event_sync_links")
    .select("*")
    .eq("google_event_id", g.id)
    .eq("family_id", familyId)
    .order("created_at", { ascending: true })
    .limit(1).throwOnError();
  let link = ((linkRows ?? [])[0] as LinkRow | undefined) ?? null;

  if (link) await outbox.assertInboundIdle(admin, familyId, link.event_id);

  /* ---------- cancellations ---------- */
  if (g.status === "cancelled") {
    if (link && isExceptionLink(link)) {
      // Detaching an occurrence makes Google report the *original* occurrence as
      // cancelled, and a later sync can re-key the detached instance. So only a
      // confirmed deletion of the detached occurrence itself may remove it; the
      // parent's exclusion is left in place either way.
      const state = await detachedOccurrenceState(conn, source, link);
      if (state.status === "live" && state.event && state.event.id !== link.google_event_id) {
        await adoptOccurrenceIdentity(admin, link, state.event);
      }
      if (exceptionCancellationAction({ occurrenceState: state.status }) === "remove") {
        const removedEventId = link.event_id;
        await withShiftReconcile(admin, familyId, [removedEventId], async () => {
          const { error } = await (admin as unknown as AnyDb).rpc("delete_google_inbound_event", { _family: familyId, _event: removedEventId });
          if (error) throw error;
        });
      }
      return;
    }
    if (link) {
      // A tombstone can be stale, or the leftover of a cross-calendar move, so
      // never delete before Google confirms this exact event is really gone.
      let remoteState: "live" | "cancelled" | "missing" | "unknown" = "unknown";
      if (link.calendar_source_id === source.id && source['external_calendar_id']) {
        try {
          remoteState = await google.getEventState(
            conn.connectionKey,
            source['external_calendar_id'],
            g.id,
          );
        } catch (error) {
          if (error instanceof GoogleAuthError) throw error;
          console.error("[google-sync] cancellation verification failed", error);
          remoteState = "unknown";
        }
      }
      const action = cancellationAction({
        link,
        sourceId: source.id,
        googleEventId: g.id,
        remoteState,
      });
      if (action === "ignore") return;

      const { data: siblings } = await admin
        .from("event_sync_links")
        .select("id")
        .eq("event_id", link.event_id).throwOnError();
      // deleting one Google branch removes only that branch of the logical event
      if ((siblings ?? []).length > 1) {
        await removeBranchParticipation(admin, familyId, link);
      } else {
        const removedEventId = link.event_id;
        await withShiftReconcile(admin, familyId, [removedEventId], async () => {
          const { error } = await (admin as unknown as AnyDb).rpc("delete_google_inbound_event", { _family: familyId, _event: removedEventId });
          if (error) throw error;
        });
      }
      return;
    }
    // Cancelled single occurrence of a series we know about. A live detached
    // exception may already represent it (that is what detaching looks like in
    // Google), so nothing local is deleted here — only the parent exclusion is
    // (re)asserted, which is exactly the app's own "this event only" semantics.
    if (g.recurringEventId) {
      const { data: seriesLink } = await admin
        .from("event_sync_links")
        .select("event_id, calendar_source_id")
        .eq("google_event_id", g.recurringEventId)
        .eq("family_id", familyId)
        .maybeSingle().throwOnError();
      const day = dayOf(g.originalStartTime?.date ?? g.originalStartTime?.dateTime);
      if (seriesLink && seriesLink.calendar_source_id === source.id && day) {
        await withShiftReconcile(admin, familyId, [seriesLink.event_id], () =>
          addExcludedDate(admin, familyId, seriesLink.event_id, day),
        );
      }
    }
    return;
  }

  /* ---------- linked exception: keep the parent's exclusion asserted ---------- */
  // A detached occurrence we already track can outlive the parent's excluded
  // date (older imports, or a series edited after the exception was created).
  // Re-assert it by strong series identity so Google's single occurrence never
  // shows up alongside an expanded master occurrence for the same date.
  if (link && link.google_recurring_event_id) {
    const occurrenceDay =
      dayOf(g.originalStartTime?.date ?? g.originalStartTime?.dateTime) ??
      dayOf(link.google_original_start);
    if (occurrenceDay) {
      const { data: parentLinks } = await admin
        .from("event_sync_links")
        .select("event_id, calendar_source_id")
        .eq("family_id", familyId)
        .eq("google_event_id", link.google_recurring_event_id).throwOnError();
      type ParentLinkRow = { event_id: string; calendar_source_id: string };
      const parentLink =
        ((parentLinks ?? []) as ParentLinkRow[]).find((l) => l.calendar_source_id === source.id) ??
        ((parentLinks ?? []) as ParentLinkRow[])[0] ??
        null;
      if (parentLink && parentLink.event_id !== link.event_id) {
        await withShiftReconcile(admin, familyId, [parentLink.event_id], () =>
          addExcludedDate(admin, familyId, parentLink.event_id, occurrenceDay),
        );
      }
    }
  }

  /* ---------- single-occurrence exception of a known series ---------- */
  if (!link && g.recurringEventId) {

    // family-scoped: the parent branch may live in the other connected calendar
    const { data: seriesLinks } = await admin
      .from("event_sync_links")
      .select("event_id, branch_key, calendar_source_id")
      .eq("google_event_id", g.recurringEventId)
      .eq("family_id", familyId).throwOnError();
    type SeriesLinkRow = { event_id: string; branch_key: string | null; calendar_source_id: string };
    const candidates = (seriesLinks ?? []) as SeriesLinkRow[];
    const seriesLink =
      candidates.find((l: SeriesLinkRow) => l.calendar_source_id === source.id) ??
      candidates[0] ??
      null;
    if (seriesLink) {
      const day = dayOf(g.originalStartTime?.date ?? g.originalStartTime?.dateTime);

      // Idempotency: a local detached exception for this exact Google instance
      // may already exist (earlier inbound pass, a pruned link row, or the same
      // instance seen through another connected calendar). Reuse it instead of
      // creating a second local card for the same occurrence.
      const detached = await findDetachedException(admin, familyId, source.id, g);
      let eventId = detached;
      if (!eventId) {
        if (!day) return;
        // The parent exclusion, replacement event, family participants and the
        // inherited caregiver assignment commit in one database transaction;
        // timesheets then reconcile exactly like an in-app occurrence move.
        await withShiftReconcile(
          admin,
          familyId,
          [seriesLink.event_id],
          async () => {
            eventId = await createExceptionEvent(
              admin,
              source,
              g,
              initials,
              seriesLink.event_id,
              seriesLink['branch_key'] ?? "",
              day,
            );
          },
          [],
        );
      } else if (day) {
        await withShiftReconcile(admin, familyId, [seriesLink.event_id], () =>
          addExcludedDate(admin, familyId, seriesLink.event_id, day),
        );
      }
      if (!eventId) return;
      // keep the Google linkage (instance id / recurringEventId) authoritative
      await admin
        .from("events")
        .update({
          external_event_id: g.id,
          external_recurring_event_id: g.recurringEventId,
          last_change_source: "google",
        })
        .eq("id", eventId).throwOnError();
      await admin.from("event_sync_links").upsert(
        {
          family_id: familyId,
          event_id: eventId,
          calendar_source_id: source.id,
          google_event_id: g.id,
          google_recurring_event_id: g.recurringEventId,
          google_original_start: originalStartKey(g.originalStartTime),
          branch_key: "",
          google_etag: g.etag ?? null,
          google_updated_at: g.updated ?? null,
          last_source: "google",
        },
        { onConflict: "event_id,branch_key" },
      ).throwOnError();
      if (!detached) return;
      // an already-known exception falls through to the normal update path so a
      // fresh Google edit of the same occurrence is applied in place
      const { data: adoptedRows } = await admin
        .from("event_sync_links")
        .select("*")
        .eq("family_id", familyId)
        .eq("event_id", eventId)
        .order("created_at", { ascending: true })
        .limit(1).throwOnError();
      link = ((adoptedRows ?? [])[0] as LinkRow | undefined) ?? null;
      if (!link) return;

    }
  }




  /* ---------- brand new Google event ---------- */
  if (!link) {
    // reuse an existing local row for this Google id when its link row is gone,
    // so a pruned link never produces a duplicate local copy
    // A master this household already knows must never become a second local
    // card: recover the existing local event by its Google id (link row or the
    // event's own Google columns) before falling back to creating one.
    // Match on the exact Google id only. Matching a recurring-parent id would
    // adopt a detached exception / materialized occurrence row (those store the
    // master id in *_recurring_event_id), which would overwrite that one-off
    // change and leave the series with no local card of its own.
    const { data: knownLink } = await admin
      .from("event_sync_links")
      .select("event_id")
      .eq("family_id", familyId)
      .eq("google_event_id", g.id)
      .limit(1)
      .maybeSingle().throwOnError();
    const { data: existingLocal } = await admin
      .from("events")
      .select("id")
      .eq("family_id", familyId)
      .eq("external_event_id", g.id)
      .limit(1)
      .maybeSingle().throwOnError();
    // The self-originated echo of an outbound create: Google returns our own
    // marker, so the originating row is adopted even when its sync link has not
    // landed yet. Nothing is deleted or replaced — the same app event id, its
    // recurrence, classification and calendar assignment all stay in place.
    const markedId = g.extendedProperties?.private?.["ofc_event_id"] ?? null;
    let originId: string | undefined;
    if (markedId) {
      const { data: origin } = await admin
        .from("events")
        .select("id")
        .eq("family_id", familyId)
        .eq("id", markedId)
        .maybeSingle().throwOnError();
      originId = (origin?.id as string | undefined) ?? undefined;
    }
    const recovered =
      (knownLink?.event_id as string | undefined) ??
      (existingLocal?.id as string | undefined) ??
      originId;

    if (recovered) await outbox.assertInboundIdle(admin, familyId, recovered);
    const newId = recovered ?? (await createLocalEvent(admin, source, g, initials, null));
    await admin.from("event_sync_links").upsert(
      {
        family_id: familyId,
        event_id: newId,
        calendar_source_id: source.id,
        google_event_id: g.id,
        google_recurring_event_id: g.recurringEventId ?? null,
        branch_key: "",
        google_etag: g.etag ?? null,
        google_updated_at: g.updated ?? null,
        last_source: "google",
      },
      { onConflict: "event_id,branch_key" },
    ).throwOnError();
    return;
  }


  /* ---------- update of a linked event ---------- */
  const { data: event } = await admin
    .from("events")
    .select("*, event_members(family_member_id, weekdays)")
    .eq("id", link.event_id)
    .maybeSingle().throwOnError();
  if (!event) return;

  if (
    !shouldApplyGoogleChange(
      link,
      { etag: g.etag, updated: g.updated },
      { updated_at: event.updated_at, last_change_source: event.last_change_source },
    )
  ) {
    return;
  }

  const branch = branchForLink(event, link, initials);
  // per-person weekday branches share one local start/end: a Google time edit on
  // a single branch is flagged for review instead of moving every branch
  const timeReview = branchTimeReview({
    local: {
      branchKey: link['branch_key'] ?? "",
      start_at: event.start_at,
      end_at: event.end_at,
      all_day: event.all_day,
    },
    google: g,
  });
  if (timeReview) console.warn("[google-sync] unsupported branch time edit", link.id, timeReview);
  // per-person weekday branches share one local title: a Google rename of a
  // single branch is flagged for review instead of retitling every branch
  const titleReview = branchTitleReview({
    local: { branchKey: link['branch_key'] ?? "", title: event.title },
    branchInitials: branchInitials(branch, initials),
    google: g,
  });
  if (titleReview) console.warn("[google-sync] unsupported branch title edit", link.id, titleReview);
  // Google-owned fields only: event_members, weekdays and event type stay untouched
  const patch = seriesPatchFromGoogle({
    local: {
      title: event.title,
      memberCount: (event.event_members ?? []).length,
      branchKey: link['branch_key'] ?? "",
    },
    branchInitials: branchInitials(branch, initials),
    google: g,
    omitTimes: Boolean(timeReview),
    omitTitle: Boolean(titleReview),
  });
  // An assigned caregiver shift changed in Google reconciles timesheets like an
  // in-app edit: durable job first, then the mutation, then one transaction
  // across every editable sheet.
  // per-person weekday branches share one local rule: a Google recurrence edit
  // on a single branch is flagged for review instead of rewriting that rule
  const recurrenceReview = branchRecurrenceReview({
    local: {
      branchKey: link['branch_key'] ?? "",
      recurrence_rule: event.recurrence_rule,
      recurrence_until: event.recurrence_until ?? null,
    },
    google: g,
  });
  if (recurrenceReview) {
    console.warn("[google-sync] unsupported branch recurrence edit", link.id, recurrenceReview);
  }
  const review = [recurrenceReview, timeReview, titleReview].filter(Boolean).join(" ") || null;

  const eventId = link.event_id;
  const linkId = link.id;
  const moved = link.calendar_source_id !== source.id;
  await withShiftReconcile(admin, familyId, [eventId], async () => {
    // The exclusion trigger unions any Google EXDATE additions with the live
    // locked row. Refuse a stale master patch without advancing its link.
    await admin.from("events").update({
      ...patch,
      ...(moved ? { calendar_source_id: source.id } : {}),
    }).eq("id", eventId).eq("family_id", familyId)
      .eq("updated_at", event.updated_at).select("id").single().throwOnError();
    await admin
      .from("event_sync_links")
      .update({
        calendar_source_id: source.id,
        google_etag: g.etag ?? null,
        google_updated_at: g.updated ?? null,
        google_recurring_event_id: g.recurringEventId ?? null,
        last_source: "google",
        sync_error: review,
      })
      .eq("id", linkId).throwOnError();
  });
}


/** The participation branch a link represents, used only for title formatting. */
function branchForLink(
  event: EventRow,
  link: LinkRow,
  _initials: Map<string, string>,
): SyncBranch {
  const participants = (event.event_members ?? []).map((m) => ({
    member_id: m.family_member_id,
    weekdays: m.weekdays,
  }));
  const branches = computeBranches({
    recurrence_rule: event.recurrence_rule,
    participants,
    member_ids: participants.map((p) => p.member_id),
  });
  return (
    branches.find((b) => b.key === link['branch_key']) ?? {
      key: link['branch_key'],
      weekdays: null,
      memberIds: participants.map((p) => p.member_id),
    }
  );
}

/**
 * One Google branch was deleted externally: drop the weekdays it covered from
 * the members that only attended on those days, leaving other branches intact.
 */
async function removeBranchParticipation(admin: Admin, familyId: string, link: LinkRow): Promise<void> {
  const { error } = await (admin as unknown as AnyDb).rpc("remove_google_inbound_branch", {
    _family: familyId,
    _event: link.event_id, _link: link.id,
  });
  if (error) throw error;
}


/**
 * The link of a detached exception, found by its durable occurrence identity
 * (household + calendar + recurring series + original start) rather than by the
 * transient Google instance id.
 */
async function findExceptionLinkByOccurrence(
  admin: Admin,
  familyId: string,
  sourceId: string,
  g: GoogleEvent,
): Promise<LinkRow | null> {
  const originalStart = originalStartKey(g.originalStartTime);
  if (!g.recurringEventId || !originalStart) return null;
  const { data } = await admin
    .from("event_sync_links")
    .select("*")
    .eq("family_id", familyId)
    .eq("google_recurring_event_id", g.recurringEventId)
    .order("created_at", { ascending: true }).throwOnError();
  const rows = (data ?? []) as LinkRow[];
  const matches = rows.filter(
    (l) => isExceptionLink(l) && sameOriginalStart(l.google_original_start ?? null, originalStart),
  );
  return (
    matches.find((l) => l.calendar_source_id === sourceId) ?? matches[0] ?? null
  );
}

/**
 * Whether the detached occurrence a link points at still exists in Google.
 *
 * Unknown on any lookup failure on purpose: keeping a local exception is always
 * safer than deleting an occurrence a household actually moved.
 */
async function detachedOccurrenceState(
  conn: ConnectionContext,
  source: SourceRow,
  link: LinkRow,
): Promise<{ status: "live" | "gone" | "unknown"; event?: GoogleEvent }> {
  if (!source['external_calendar_id'] || link.calendar_source_id !== source.id) {
    return { status: "unknown" };
  }
  try {
    const direct = await google.getEventState(
      conn.connectionKey,
      source['external_calendar_id'],
      link.google_event_id,
    );
    if (direct === "live") return { status: "live" };
    const occurrence = await google.findLiveOccurrence(
      conn.connectionKey,
      source['external_calendar_id'],
      link.google_recurring_event_id!,
      link.google_original_start!,
    );
    return occurrence ? { status: "live", event: occurrence } : { status: "gone" };
  } catch (error) {
    if (error instanceof GoogleAuthError) throw error;
    console.error("[google-sync] occurrence verification failed", link.id, error);
    return { status: "unknown" };
  }
}

/** Re-points a detached exception at the instance id Google now uses. */
async function adoptOccurrenceIdentity(
  admin: Admin,
  link: LinkRow,
  g: GoogleEvent,
): Promise<void> {
  await admin.from("events").update({ external_event_id: g.id, last_change_source: "google" }).eq("id", link.event_id).throwOnError();
  await admin
    .from("event_sync_links")
    .update({ google_event_id: g.id, google_etag: g.etag ?? null, google_updated_at: g.updated ?? null })
    .eq("id", link.id).throwOnError();
}

/**
 * Finds the local detached exception that already represents this exact Google
 * instance, using the strongest identity available and never widening beyond
 * the household. Read-only: it only decides whether a new row is needed.
 */
async function findDetachedException(
  admin: Admin,
  familyId: string,
  sourceId: string,
  g: GoogleEvent,
): Promise<string | null> {
  // 1. an existing link row for this exact Google instance
  const { data: linkRows } = await admin
    .from("event_sync_links")
    .select("event_id")
    .eq("family_id", familyId)
    .eq("google_event_id", g.id)
    .order("created_at", { ascending: true })
    .limit(1).throwOnError();
  const linked = (linkRows ?? [])[0]?.event_id as string | undefined;
  if (linked) return linked;

  // 1b. the durable occurrence identity: recurring series + original start.
  // Google's instance id is transient, so this is what survives a re-key.
  const byOccurrence = await findExceptionLinkByOccurrence(admin, familyId, sourceId, g);
  if (byOccurrence) return byOccurrence.event_id;

  // 2. a local event already stamped with this Google instance id
  const { data: byInstance } = await admin
    .from("events")
    .select("id")
    .eq("family_id", familyId)
    .eq("external_event_id", g.id)
    .order("created_at", { ascending: true })
    .limit(1).throwOnError();
  const stamped = (byInstance ?? [])[0]?.id as string | undefined;
  if (stamped) return stamped;

  // 3. an orphan one-off of the same Google series on the same occurrence day
  const day = dayOf(g.originalStartTime?.date ?? g.originalStartTime?.dateTime);
  if (!g.recurringEventId || !day) return null;
  const { data: orphans } = await admin
    .from("events")
    .select("id, start_at")
    .eq("family_id", familyId)
    .eq("external_recurring_event_id", g.recurringEventId)
    .is("recurrence_rule", null)
    .order("created_at", { ascending: true }).throwOnError();
  for (const row of (orphans ?? []) as { id: string; start_at: string }[]) {
    if (dayOf(row.start_at) === day) return row.id;
  }
  return null;
}



/**
 * Creates the detached local event for a Google-edited single occurrence of an
 * app-created series.
 *
 * Unlike `createLocalEvent`, this inherits everything the app owns from the
 * parent branch (event type and family assignments) and strips the generated
 * member suffix from the Google title, so an external instance edit never
 * degrades into an unassigned import.
 */
async function createExceptionEvent(
  admin: Admin,
  source: SourceRow,
  g: GoogleEvent,
  initials: Map<string, string>,
  parentEventId: string,
  branchKey: string,
  day: string,
): Promise<string | null> {
  const { data: parent } = await admin
    .from("events")
    .select("*, event_members(family_member_id, weekdays)")
    .eq("id", parentEventId)
    .maybeSingle().throwOnError();
  if (!parent) return null;

  const parentRow = parent as EventRow;
  const branch = branchForLink(
    parentRow,
    { branch_key: branchKey } as LinkRow,
    initials,
  );
  const fields = exceptionEventFields({
    parent: { title: parentRow.title, event_type: parentRow.event_type },
    branch,
    branchInitials: branchInitials(branch, initials),
    google: g,
  });

  // One service-only transaction: parent exclusion, replacement event with
  // split lineage, family participants and the inherited caregiver assignment.
  // A parent with no assignment row (removed in the app) yields no assignment.
  const { data, error } = await (admin as unknown as AnyDb).rpc(
    "google_apply_exception_atomic",
    {
      _family: source.family_id,
      _source: source.id,
      _parent: parentEventId,
      _day: day,
      _event: {
        title: fields.title,
        start_at: fields.start_at,
        end_at: fields.end_at,
        all_day: fields.all_day,
        location: g.location ?? parentRow.location ?? null,
        notes: g.description ?? parentRow.notes ?? null,
        event_type: fields.event_type,
        needs_family_assignment: fields.needs_family_assignment,
        external_event_id: g.id,
        external_recurring_event_id: g.recurringEventId ?? null,
      },
      _member_ids: fields.member_ids,
    },
  );
  if (error) throw error;
  return (data as string | null) ?? null;
}


/**
 * Creates the local event for something that was made in Google.
 *
 * Family assignment is deliberately left empty and flagged so an Owner can
 * assign members in the app; nothing is guessed from the Google title.
 */
async function createLocalEvent(
  admin: Admin,
  source: SourceRow,
  g: GoogleEvent,
  _initials: Map<string, string>,
  detachedFrom: string | null,
): Promise<string> {
  const times = fromGoogleTimes(g);
  const rec = detachedFrom
    ? { rule: null, weekdays: null, until: null, excludedDates: [] }
    : fromGoogleRecurrence(g.recurrence);
  const { data, error } = await admin
    .from("events")
    .insert({
      family_id: source.family_id,
      calendar_source_id: source.id,
      title: (g.summary ?? "Untitled event").trim() || "Untitled event",
      start_at: times.start_at,
      end_at: times.end_at,
      all_day: times.all_day,
      location: g.location ?? null,
      notes: g.description ?? null,
      // A background-coverage calendar (babysitter) imports as childcare so the
      // occurrence keeps its coverage classification.throwOnError(); its own Google title is
      // preserved either way.
      event_type: source.display_mode === "coverage_background" ? "childcare" : "other",
      recurrence_rule: localRuleFromGoogle(rec),
      recurrence_until: rec.until,
      excluded_dates: rec.excludedDates,
      external_event_id: g.id,
      external_recurring_event_id: g.recurringEventId ?? null,
      needs_family_assignment: true,
      last_change_source: "google",
    })
    .select("id")
    .single();
  if (error) throw error;
  return data.id as string;
}

/** Pulls changes for one connected calendar, incrementally when possible. */
export async function pullSource(
  admin: Admin,
  conn: ConnectionContext,
  source: SourceRow,
  initial = false,
  webhook?: string,
): Promise<{ applied: number; ok: boolean }> {
  const started = Date.now();
  const now = new Date(started).toISOString();
  let complete = false;
  let labelChanged = false;
  let deferred = 0;
  let applied = 0;
  try {
    await assertGoogleSyncRunner();
    const calendarId = source.external_calendar_id;
    if (!calendarId) return { applied, ok: false };
    if (source.sync_status === "needs_attention") {
      // Read effective writer access before resuming the existing mapping.
      const calendars = await google.listCalendars(conn.connectionKey);
      if (!calendars.some((calendar) => calendar.id === calendarId && ["writer", "owner"].includes(calendar.accessRole ?? ""))) throw new google.GoogleCalendarUnavailableError("Google calendar writer access is still unavailable");
    }
    // The stable calendarId is the identity: a rename in Google just refreshes
    // the local label, it never creates a new connection.
    const remote = await google.getCalendar(conn.connectionKey, calendarId);
    // A linked OFC calendar (calendar_kind "custom") keeps its own name as the
    // authority; only plain Google calendars follow Google's title.
    const renamed =
      (source as { calendar_kind?: string | null }).calendar_kind === "custom"
        ? null
        : calendarNameChange(source.name, remote.summary);
    // Timezone housekeeping happens here so users never have to touch Google's
    // own calendar settings after connecting.
    const googleTimeZone = await reconcileSourceTimeZone(admin, conn, source, remote);

    const initials = await initialsFor(admin, source.family_id);
    const window = syncWindow(new Date(), initial);
    let res = await google.listEvents(conn.connectionKey, calendarId, {
      syncToken: initial ? null : source.google_sync_token,
      ...window,
    });
    if (res.invalidSyncToken) {
      res = await google.listEvents(conn.connectionKey, calendarId, window);
    }

    for (const item of res.items) {
      // A failing item may already have committed writes; refresh conservatively.
      applied += 1;
      try {
        await assertGoogleSyncRunner();
        await applyGoogleEvent(admin, conn, source, item, initials);
      } catch (error) {
        if ((error as { code?: string } | null)?.code !== "PGC01") throw error;
        deferred += 1;
      }
    }

    // Keep the old token and diagnostics: replay these changes after outbound
    // work finishes, without reporting lease contention as an API failure.
    if (deferred) return { applied, ok: false };

    await assertGoogleSyncRunner();
    let update = admin
      .from("calendar_sources")
      .update({
        google_sync_token: res.nextSyncToken ?? source.google_sync_token,
        last_synced_at: new Date().toISOString(),
        ...(renamed ? { name: renamed } : {}),
        ...(googleTimeZone ? { google_time_zone: googleTimeZone } : {}),
        ...sourceSyncPatch({ outcome: "ok", failureCount: 0, now }),
      })
      .eq("id", source.id);
    if (source.updated_at) update = update.eq("updated_at", source.updated_at);
    const { data: updated, error: updateError } = await update.select("id");
    if (updateError) throw updateError;
    complete = Boolean(updated?.length);
    labelChanged = complete && !!renamed;
    return { applied, ok: complete };
  } catch (error) {
    if (error instanceof GoogleAuthError || error instanceof GoogleSyncLeaseLost) throw error;
    const unavailable = error instanceof google.GoogleCalendarUnavailableError;
    const reason = unavailable
      ? "The Google calendar connected to this family can no longer be found."
      : error instanceof Error
        ? error.message
        : "Temporary sync failure";
    // Pause, never mutate: local events keep their Google linkage so sync can
    // resume unchanged if access comes back.
    await assertGoogleSyncRunner();
    let failureUpdate = admin
      .from("calendar_sources")
      .update(
        sourceSyncPatch({
          outcome: unavailable ? "unavailable" : "transient",
          reason,
          failureCount: source.sync_failure_count ?? 0,
          now,
        }),
      )
      .eq("id", source.id);
    if (source.updated_at) failureUpdate = failureUpdate.eq("updated_at", source.updated_at);
    await failureUpdate.throwOnError();
    console.error(
      unavailable ? "[google-sync] calendar unavailable, sync paused" : "[google-sync] transient failure",
      source.id,
      reason,
    );
    return { applied, ok: false };
  } finally {
    // A partial import can have committed changes before a later item failed.
    if (applied > deferred || labelChanged) await signalGoogleImport(admin, source.family_id, started, complete, webhook);
  }
}

/** Pull every connected calendar for a household. */
async function pullHouseholdOwned(
  admin: Admin,
  familyId: string,
  initial = false,
  webhook?: string,
): Promise<{ applied?: number; failed?: number; skipped?: string }> {
  let applied = 0;
  let failed = 0;
  const result = await guard(admin, familyId, async () => {
    const conn = await getConnection(admin, familyId);
    if (!conn) return { skipped: "not_connected" };
    const sources = await googleSources(admin, familyId, true);
    if (sources.length === 0) return { skipped: "no_google_calendar" };
    for (const source of sources) {
      const outcome = await pullSource(admin, conn, source, initial, webhook);
      applied += outcome.applied;
      if (!outcome.ok) failed += 1;
    }

    return { applied, failed };
  });
  return { applied, failed, ...result };
}

/**
 * Pull a chosen subset of a household's connected calendars.
 *
 * Same pipeline (and therefore the same duplicate protection) as
 * `pullHousehold`; the only difference is that callers who care about a few
 * calendars — the pre-send refresh for emailed summaries, for instance — do not
 * have to touch the rest of the household. `sourceIds = null` means all.
 */
async function pullSelectedSourcesOwned(
  admin: Admin,
  familyId: string,
  sourceIds: string[] | null,
): Promise<{ applied?: number; attempted?: number; failed?: number; skipped?: string }> {
  let applied = 0;
  let failed = 0;
  const result = await guard(admin, familyId, async () => {
    const conn = await getConnection(admin, familyId);
    if (!conn) return { skipped: "not_connected" };
    const all = await googleSources(admin, familyId, true);
    const wanted = sourceIds ? all.filter((s) => sourceIds.includes(s.id)) : all;
    if (wanted.length === 0) return { skipped: "no_google_calendar" };
    for (const source of wanted) {
      const outcome = await pullSource(admin, conn, source, false);
      applied += outcome.applied;
      if (!outcome.ok) failed += 1;
    }

    return { applied, attempted: wanted.length, failed };
  });
  return { applied, failed, ...result };
}

/* --------------------------------------------------------------- reconcile */

/**
 * Safety net for missed push notifications: re-reads the sync window, repairs
 * app events that never reached Google, and refreshes expiring push channels.
 * Uses the same link table as live sync, so it cannot create duplicates.
 */
async function reconcileHouseholdOwned(
  admin: Admin,
  familyId: string,
  initial = false,
): Promise<{
  applied?: number;
  failed?: number;
  repaired?: number;
  unsynced?: number;
  failures?: string[];
  skipped?: string;
}> {

  let applied = 0;
  let failed = 0;
  const result = await guard(admin, familyId, async () => {
    const conn = await getConnection(admin, familyId);
    if (!conn) return { skipped: "not_connected" };
    let sources = await googleSources(admin, familyId, true);
    if (sources.length === 0) return { skipped: "no_google_calendar" };
    // Recover only verified writer access, retaining all identities and errors
    // until a subsequent successful pull supersedes them.
    const paused = sources.filter((source) => source.sync_status === "needs_attention");
    if (paused.length) {
      let calendars: google.GoogleCalendarSummary[] = [];
      try { calendars = await google.listCalendars(conn.connectionKey); }
      catch (error) {
        if (error instanceof GoogleAuthError || error instanceof GoogleSyncLeaseLost) throw error;
        failed += 1;
      }
      for (const source of paused) {
        if (!source.external_calendar_id || !calendars.some((calendar) => calendar.id === source.external_calendar_id && ["writer", "owner"].includes(calendar.accessRole ?? ""))) { failed += 1; continue; }
        try {
        await google.getCalendar(conn.connectionKey, source.external_calendar_id);
        await assertGoogleSyncRunner();
        let update = admin.from("calendar_sources").update({ sync_status: "active", sync_paused_at: null }).eq("id", source.id).eq("family_id", familyId);
        if (source.updated_at) update = update.eq("updated_at", source.updated_at);
        const { data: updated, error } = await update.select("id");
        if (error) throw error;
        if (!updated?.length) failed += 1;
        } catch (error) {
          if (error instanceof GoogleAuthError || error instanceof GoogleSyncLeaseLost) throw error;
          failed += 1;
        }
      }
    }
    // Preserve the existing drain-before-inbound order and version guards.
    const replay = await outbox.replayOutbox(admin, familyId);
    if (replay.attention || replay.skipped || replay.pending) failed += 1;
    sources = await googleSources(admin, familyId, true);
    for (const source of sources) {
      const outcome = await pullSource(admin, conn, source, initial);
      applied += outcome.applied;
      if (!outcome.ok) failed += 1;
    }
    // Partial failures must not starve eligible outbound repairs below.
    sources = await googleSources(admin, familyId, true);

    // app events inside the forward window whose Google counterpart is missing.
    // A link row alone is not proof of a working sync: it can point at a
    // calendar that is no longer eligible, or at a Google event that was deleted.
    const { timeMin, timeMax } = syncWindow(new Date(), false);
    const { data: candidates } = await admin
      .from("events")
      .select("id, start_at, recurrence_rule, all_day, calendar_source_id")
      .eq("family_id", familyId)
      .lte("start_at", timeMax).throwOnError();
    const { data: linked } = await admin
      .from("event_sync_links")
      .select("event_id")
      .eq("family_id", familyId).throwOnError();
    const linkedIds = new Set((linked ?? []).map((l: { event_id: string }) => l.event_id));
    // read-only Apple/iCloud subscription events are never pushed outbound
    const subscriptionIds = await subscriptionSourceIds(admin, familyId);

    let repaired = 0;
    let unsynced = 0;
    const failures: string[] = [];

    for (const candidate of (candidates ?? []) as {
      id: string;
      start_at: string;
      recurrence_rule: string | null;
      all_day: boolean;
      calendar_source_id: string | null;
    }[]) {
      await assertGoogleSyncRunner();
      if (candidate.calendar_source_id && subscriptionIds.has(candidate.calendar_source_id)) continue;
      if (!candidate.recurrence_rule && candidate.start_at < timeMin) continue;

      const destination = sources.find((source) => source.id === candidate.calendar_source_id) ?? sources.find((source) => source.is_main);
      if (destination && destination.sync_status !== "active") {
        unsynced += 1; failures.push(`${candidate.id}: calendar_unavailable`); continue;
      }
      try {
      if (linkedIds.has(candidate.id)) {
        const { pruned } = await pruneStaleLinks(
          admin,
          conn,
          familyId,
          sources,
          candidate.id,
        );
        // nothing stale: every branch still points at a live Google event.
        // Two exceptions: recurring timed series written before the DST fix still
        // carry UTC recurrence metadata, and a live link can belong to an
        // obsolete branch representation after a shared <-> per-person switch.
        if (
          pruned === 0 &&
          !(await hasObsoleteBranchLinks(admin, familyId, candidate.id)) &&
          !(await hasMissingBranchLinks(admin, familyId, candidate.id)) &&
          !(await needsBodyRepatch(admin, familyId, candidate, candidate.id))
        ) {
          // A stale live master is repaired in place: the already-generated body
          // is PATCHed onto the same Google master, keeping local event, link and
          // Google ids. A healthy master classifies clean and is not written to.
          const dst = await repairStaleRecurringBodies(
            admin,
            conn,
            familyId,
            sources,
            candidate.id,
          );
          if (dst.repaired > 0) repaired += dst.repaired;
          if (dst.failed > 0) { unsynced += dst.failed; failures.push(`${candidate.id}: recurring_repair_failed`); }
          continue;
        }
      }

      // One unpushable event must not abort the whole household's pass — but it
      // must never be counted as repaired either, or the run reports success
      // while the event is still missing from Google.
        const outcome = await pushEvent(admin, familyId, candidate.id);
        if (outcome.pending) { unsynced += 1; failures.push(`${candidate.id}: delivery_pending`); continue; }
        if (outcome.skipped) {
          if (!BENIGN_PUSH_SKIPS.has(outcome.skipped)) {
            unsynced += 1;
            failures.push(`${candidate.id}: ${outcome.skipped}`);
          }
        } else if ((outcome.pushed ?? 0) > 0) {
          repaired += 1;
        } else {
          unsynced += 1;
          failures.push(`${candidate.id}: no_google_event_written`);
        }
      } catch (error) {
        if (error instanceof GoogleAuthError || error instanceof GoogleSyncLeaseLost) throw error;
        unsynced += 1;
        failures.push(`${candidate.id}: ${error instanceof Error ? error.message : "unknown_error"}`);
        console.error("[google-sync] reconcile push failed", candidate.id, error);
      }
    }


    await ensureWatchChannels(admin, conn, sources);
    // last_synced_at only advances for a pass where every eligible event landed.
    if (failed === 0 && unsynced === 0 && !(await completeGoogleReconciliation())) { unsynced += 1; failures.push("Account reconciliation remains incomplete"); }
    return { applied, repaired, unsynced, failures };
  });
  return { applied, failed, ...result };

}

export async function pullHousehold(admin: Admin, familyId: string, initial = false, webhook?: string) {
  return withGoogleSyncRunner(admin as unknown as RunnerDb, familyId, () => pullHouseholdOwned(admin, familyId, initial, webhook));
}
export async function pullSelectedSources(admin: Admin, familyId: string, sourceIds: string[] | null) {
  return withGoogleSyncRunner(admin as unknown as RunnerDb, familyId, () => pullSelectedSourcesOwned(admin, familyId, sourceIds));
}
export async function reconcileHousehold(admin: Admin, familyId: string) {
  return withGoogleSyncRunner(admin as unknown as RunnerDb, familyId, () => reconcileHouseholdOwned(admin, familyId));
}

/** Callback and recovery runner share the same atomic lease and authoritative result. */
export async function runAcceptedManualSync(admin: Admin, familyId: string, attemptId: string, _initial = false) {
  return withGoogleSyncRunner(admin as unknown as RunnerDb, familyId, async () => {
    const { data: attempt, error } = await admin.from("google_sync_attempts").select("initial").eq("id", attemptId).eq("family_id", familyId).single();
    if (error) throw error;
    return reconcileHouseholdOwned(admin, familyId, attempt.initial === true);
  }, attemptId);
}

/* ------------------------------------------------------------ push channels */

export function webhookAddress(origin: string): string {
  return new URL("/api/public/google-calendar/notify", origin).toString();
}

/** (Re)registers Google push channels when missing or close to expiry. */
export async function ensureWatchChannels(
  admin: Admin,
  conn: ConnectionContext,
  sources: SourceRow[],
): Promise<void> {
  const origin = process.env["PUBLIC_APP_ORIGIN"];
  const token = process.env["LOVABLE_CRON_SECRET"];
  if (!origin || !token) return; // no public origin configured: reconciliation still covers us

  for (const source of sources) {
    const { data } = await admin
      .from("calendar_sources")
      .select("google_channel_id, google_channel_expires_at")
      .eq("id", source.id)
      .maybeSingle();
    const expires = data?.google_channel_expires_at
      ? Date.parse(data.google_channel_expires_at)
      : 0;
    if (data?.google_channel_id && expires > Date.now() + 24 * 60 * 60 * 1000) continue;

    try {
      const channelId = `ofc-${source.id}-${Date.now()}`;
      const watch = await google.watchCalendar(
        conn.connectionKey,
        source['external_calendar_id']!,
        channelId,
        webhookAddress(origin),
        token,
      );
      await admin
        .from("calendar_sources")
        .update({
          google_channel_id: watch.id,
          google_channel_resource_id: watch.resourceId,
          google_channel_expires_at: watch.expiration
            ? new Date(Number(watch.expiration)).toISOString()
            : null,
        })
        .eq("id", source.id);
    } catch (error) {
      console.error("[google-sync] watch registration failed", error);
    }
  }
}

/**
 * Registers push channels for a household right away, without waiting for the
 * scheduled reconcile pass. Called when a Google calendar is newly attached so
 * near-real-time Google -> app notifications start immediately; renewal and
 * repair still happen in reconcile.
 */
export async function ensureWatchChannelsForFamily(admin: Admin, familyId: string): Promise<void> {
  try {
    const conn = await getConnection(admin, familyId);
    if (!conn) return;
    const sources = await googleSources(admin, familyId);
    if (sources.length === 0) return;
    await ensureWatchChannels(admin, conn, sources);
  } catch (error) {
    // Never block the connect flow: reconcile repairs missing channels.
    console.error("[google-sync] immediate watch registration failed", error);
  }
}


/** Resolves the household that owns a Google push channel id. */
export async function familyForChannel(
  admin: Admin,
  channelId: string,
): Promise<{ familyId: string } | null> {
  const { data } = await admin
    .from("calendar_sources")
    .select("family_id")
    .eq("google_channel_id", channelId)
    .maybeSingle();
  return data ? { familyId: data.family_id } : null;
}

/* ------------------------------------------------- one-time recurrence repair */

/**
 * One-time repair for Google-originated recurring series that were imported
 * before the recurrence fix and lost their `BYDAY` weekdays.
 *
 * Safe by construction:
 *  - only touches events that have Google sync links (never local-only events);
 *  - all links of an event must resolve to the SAME Google recurring master;
 *    conflicting masters (per-person weekday branches) are skipped, never guessed;
 *  - the authoritative recurrence comes from Google, never guessed from local
 *    dates, and is mapped by the same `fromGoogleRecurrence` /
 *    `localRuleFromGoogle` helpers that live sync uses;
 *  - idempotent: a row whose rule already matches Google is left alone.
 */
export interface RecurrenceRepairSummary {
  examined?: number;
  repaired?: number;
  unchanged?: number;
  skipped?: number;
  errored?: number;
  details?: string[];
  skippedReason?: string;
}

export async function repairGoogleRecurrenceRules(
  admin: Admin,
  familyId: string,
  eventIds: string[] | null = null,
): Promise<RecurrenceRepairSummary> {
  const result = await guard(admin, familyId, async () => {
    const conn = await getConnection(admin, familyId);
    if (!conn) return { skippedReason: "not_connected" };
    const sources = await googleSources(admin, familyId);
    if (sources.length === 0) return { skippedReason: "no_google_calendar" };

    let query = admin
      .from("events")
      .select("id, title, recurrence_rule, recurrence_until, excluded_dates")
      .eq("family_id", familyId)
      .not("recurrence_rule", "is", null);
    if (eventIds && eventIds.length > 0) query = query.in("id", eventIds);
    const events = ((await query).data ?? []) as {
      id: string;
      title: string;
      recurrence_rule: string | null;
    }[];

    let examined = 0;
    let repaired = 0;
    let unchanged = 0;
    let skipped = 0;
    let errored = 0;
    const details: string[] = [];

    const skip = (eventId: string, reason: string) => {
      skipped += 1;
      details.push(`skipped ${eventId}: ${reason}`);
      console.warn("[google-sync] recurrence repair skipped", eventId, reason);
    };

    for (const event of events) {
      examined += 1;
      const { data: linkRows } = await admin
        .from("event_sync_links")
        .select("calendar_source_id, google_event_id, google_recurring_event_id, branch_key")
        .eq("family_id", familyId)
        .eq("event_id", event.id);
      const links = (linkRows ?? []) as {
        calendar_source_id: string;
        google_event_id: string;
        google_recurring_event_id: string | null;
        branch_key: string;
      }[];
      if (links.length === 0) {
        skip(event.id, "no_google_links");
        continue;
      }

      // only links pointing at a currently active/eligible Google calendar
      const usable = links
        .map((l) => ({ link: l, source: sources.find((s) => s.id === l.calendar_source_id) }))
        .filter((x) => Boolean(x.source?.['external_calendar_id']));
      if (usable.length === 0) {
        skip(event.id, "no_active_google_calendar_for_links");
        continue;
      }

      // every usable link must agree on one Google recurring master
      const masters = new Set(
        usable.map((x) => x.link.google_recurring_event_id ?? x.link.google_event_id),
      );
      if (masters.size !== 1) {
        skip(event.id, `ambiguous_google_masters(${masters.size})`);
        continue;
      }
      const chosen = usable[0]!;
      const masterId = [...masters][0]!;

      try {
        const master = await google.getEvent(
          conn.connectionKey,
          chosen.source!['external_calendar_id']!,
          masterId,
        );
        if (!master.recurrence || master.recurrence.length === 0) {
          skip(event.id, "google_master_not_recurring");
          continue;
        }
        const rec = fromGoogleRecurrence(master.recurrence);
        const rule = localRuleFromGoogle(rec);
        if (!rule) {
          skip(event.id, "unmappable_google_recurrence");
          continue;
        }
        if (rule === event.recurrence_rule) {
          unchanged += 1;
          continue;
        }
        const { error } = await admin
          .from("events")
          .update({ recurrence_rule: rule, last_change_source: "google" })
          .eq("id", event.id)
          .eq("family_id", familyId);
        if (error) throw error;
        repaired += 1;
        details.push(`${event.title}: ${event.recurrence_rule} -> ${rule}`);
      } catch (error) {
        if (error instanceof GoogleAuthError) throw error;
        errored += 1;
        details.push(
          `errored ${event.id}: ${error instanceof Error ? error.message : "unknown_error"}`,
        );
        console.error("[google-sync] recurrence repair failed", event.id, error);
      }
    }

    return { examined, repaired, unchanged, skipped, errored, details };
  });
  if (result && typeof (result as { skipped?: unknown }).skipped === "string") {
    return { skippedReason: (result as { skipped: string }).skipped };
  }
  return result as RecurrenceRepairSummary;
}


/* ------------------------------------------------- read-only DST diagnostic */

export interface DstRepairDiagnostic {
  google_master_id: string;
  local_event_id: string | null;
  link_id: string | null;
  branch_key: string | null;
  calendar_source_id: string | null;
  calendar_name: string | null;
  time_zone: string | null;
  /** Dry-run classification of the existing repair path. */
  classification: "HEALTHY" | "STALE" | "SKIPPED";
  reason: string;
  probe_date: string | null;
  actual_instance_start: string | null;
  actual_instance_end: string | null;
  actual_master_start: string | null;
  actual_master_start_time_zone: string | null;
  actual_master_end: string | null;
  actual_master_end_time_zone: string | null;
  actual_master_recurrence: string[] | null;
  expected_start_wall_clock: string | null;
  expected_end_wall_clock: string | null;
  expected_time_zone: string | null;
  /** Diagnostics never write: always false / "none". */
  repair_write_attempted: false;
  google_write_method: "none";
  /** Exactly what a repair would PATCH onto the same Google master. */
  outbound: {
    start_dateTime: string | null;
    start_timeZone: string | null;
    end_dateTime: string | null;
    end_timeZone: string | null;
    recurrence: string[] | null;
  } | null;
  /** No Google write happens here, so no fresh response exists. */
  google_response: { success: null; error: null; updated: null; etag: null };
  /** Bookkeeping left by the most recent real reconcile/repair attempt. */
  last_attempt: {
    link_last_source: string | null;
    link_last_pushed_at: string | null;
    link_google_updated_at: string | null;
    link_google_etag: string | null;
    link_app_version: number | null;
    link_sync_error: string | null;
    /** Result of the most recent real DST repair write, when one happened. */
    dst_repair: {
      attempted?: boolean;
      method?: string;
      success?: boolean;
      error?: string | null;
      updated?: string | null;
      etag?: string | null;
      reason?: string;
      at?: string;
    } | null;
  } | null;
}

function blankResponse(): DstRepairDiagnostic["google_response"] {
  return { success: null, error: null, updated: null, etag: null };
}

/**
 * Read-only classification of what `hasStaleRemoteRecurringBody()` /
 * reconcile would decide for ONE linked recurring Google master, plus the exact
 * outbound body a repair would PATCH. It reuses the same `branchBody()` and the
 * same staleness helpers as the live repair path and never writes to Google or
 * to the database.
 */
export async function diagnoseDstRepair(
  admin: Admin,
  familyId: string,
  googleMasterId: string,
): Promise<DstRepairDiagnostic> {
  const base: DstRepairDiagnostic = {
    google_master_id: googleMasterId,
    local_event_id: null,
    link_id: null,
    branch_key: null,
    calendar_source_id: null,
    calendar_name: null,
    time_zone: null,
    classification: "SKIPPED",
    reason: "no_link_for_master",
    probe_date: null,
    actual_instance_start: null,
    actual_instance_end: null,
    actual_master_start: null,
    actual_master_start_time_zone: null,
    actual_master_end: null,
    actual_master_end_time_zone: null,
    actual_master_recurrence: null,
    expected_start_wall_clock: null,
    expected_end_wall_clock: null,
    expected_time_zone: null,
    repair_write_attempted: false,
    google_write_method: "none",
    outbound: null,
    google_response: blankResponse(),
    last_attempt: null,
  };

  const { data: linkRows } = await admin
    .from("event_sync_links")
    .select(
      "id, event_id, calendar_source_id, google_event_id, google_recurring_event_id, google_original_start, branch_key, google_etag, google_updated_at, last_source, last_pushed_at, app_version, sync_error, dst_repair",
    )
    .eq("family_id", familyId)
    .eq("google_event_id", googleMasterId);
  const links = (linkRows ?? []) as (LinkRow & {
    app_version: number | null;
    sync_error: string | null;
    dst_repair: NonNullable<DstRepairDiagnostic["last_attempt"]>["dst_repair"];
  })[];
  const link = links[0];
  if (!link) return base;

  base.link_id = link.id;
  base.local_event_id = link.event_id;
  base['branch_key'] = link['branch_key'];
  base.calendar_source_id = link.calendar_source_id;
  base.last_attempt = {
    link_last_source: link.last_source ?? null,
    link_last_pushed_at: link.last_pushed_at ?? null,
    link_google_updated_at: link.google_updated_at ?? null,
    link_google_etag: link.google_etag ?? null,
    link_app_version: link.app_version ?? null,
    link_sync_error: link.sync_error ?? null,
    dst_repair: link.dst_repair ?? null,
  };

  if (isExceptionLink(link)) {
    return { ...base, reason: "detached_exception_link_not_dst_repairable" };
  }

  const conn = await getConnection(admin, familyId);
  if (!conn) return { ...base, reason: "not_connected" };
  const sources = await googleSources(admin, familyId);
  const source = sources.find((s) => s.id === link.calendar_source_id);
  if (!source?.['external_calendar_id']) return { ...base, reason: "no_active_google_calendar" };
  base.calendar_name = source.name;

  const event = await loadEvent(admin, link.event_id);
  if (!event) return { ...base, reason: "local_event_missing" };
  if (event.all_day) return { ...base, reason: "all_day_event_not_dst_repairable" };
  if (!event.recurrence_rule) return { ...base, reason: "not_recurring" };

  const participants = (event.event_members ?? []).map((m) => ({
    member_id: m.family_member_id,
    weekdays: m.weekdays,
  }));
  const branches = computeBranches({
    recurrence_rule: event.recurrence_rule,
    participants,
    member_ids: participants.map((p) => p.member_id),
  });
  const branch = branches.find((b) => b.key === link['branch_key']);
  if (!branch) return { ...base, reason: `no_desired_branch_for_key("${link['branch_key']}")` };

  const timeZone = await householdTimeZone(admin, familyId);
  base.time_zone = timeZone;
  const initials = await initialsFor(admin, familyId);
  const includeInitials = await householdIncludesGoogleEventInitials(admin, familyId);
  const expected = branchBody(event, branch, initials, timeZone, includeInitials) as {
    start?: GoogleDateTime;
    end?: GoogleDateTime;
    recurrence?: string[] | null;
  };
  base.expected_start_wall_clock = expected.start?.dateTime ?? null;
  base.expected_end_wall_clock = expected.end?.dateTime ?? null;
  base.expected_time_zone = expected.start?.timeZone ?? timeZone;
  base.outbound = {
    start_dateTime: expected.start?.dateTime ?? null,
    start_timeZone: expected.start?.timeZone ?? null,
    end_dateTime: expected.end?.dateTime ?? null,
    end_timeZone: expected.end?.timeZone ?? null,
    recurrence: expected.recurrence ?? null,
  };

  let remote: GoogleEvent;
  try {
    remote = await google.getEvent(
      conn.connectionKey,
      source['external_calendar_id'],
      link.google_event_id,
    );
  } catch (error) {
    return {
      ...base,
      reason: `google_master_unreadable: ${error instanceof Error ? error.message : "unknown_error"}`,
    };
  }
  base.actual_master_start = remote.start?.dateTime ?? remote.start?.date ?? null;
  base.actual_master_start_time_zone = remote.start?.timeZone ?? null;
  base.actual_master_end = remote.end?.dateTime ?? remote.end?.date ?? null;
  base.actual_master_end_time_zone = remote.end?.timeZone ?? null;
  base.actual_master_recurrence = remote.recurrence ?? null;

  if (remoteRecurringBodyIsStale(expected, remote)) {
    return {
      ...base,
      classification: "STALE",
      reason: "master_body_differs_from_expected(start/end/timeZone/recurrence)",
    };
  }

  if (!remoteRecurringTimesAreAmbiguous(remote)) {
    return {
      ...base,
      classification: "HEALTHY",
      reason: "master_body_matches_expected_floating_wall_clock_and_iana_zone",
    };
  }

  // ambiguous body: the truth is one expanded occurrence, read read-only
  const probeMin = new Date(Date.now()).toISOString();
  const probeMax = new Date(Date.now() + 120 * 24 * 60 * 60 * 1000).toISOString();
  try {
    const instances = await google.listInstances(
      conn.connectionKey,
      source['external_calendar_id'],
      link.google_event_id,
      probeMin,
      probeMax,
    );
    for (const instance of instances) {
      if (instance.status === "cancelled") continue;
      const start = instance.start?.dateTime ?? instance.start?.date ?? null;
      const drifted = occurrenceWallClockDrifted(
        expected.start?.dateTime,
        instance.start,
        timeZone,
      );
      if (drifted) {
        return {
          ...base,
          classification: "STALE",
          reason: "expanded_occurrence_local_wall_clock_drifted",
          probe_date: start ? start.slice(0, 10) : null,
          actual_instance_start: start,
          actual_instance_end: instance.end?.dateTime ?? instance.end?.date ?? null,
        };
      }
      base.probe_date = start ? start.slice(0, 10) : base.probe_date;
      base.actual_instance_start = start;
      base.actual_instance_end = instance.end?.dateTime ?? instance.end?.date ?? null;
    }
  } catch (error) {
    return {
      ...base,
      reason: `instance_probe_failed: ${error instanceof Error ? error.message : "unknown_error"}`,
    };
  }

  return {
    ...base,
    classification: "HEALTHY",
    reason: "ambiguous_master_body_but_expanded_occurrences_keep_expected_wall_clock",
  };
}
