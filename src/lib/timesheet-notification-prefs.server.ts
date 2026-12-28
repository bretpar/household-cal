/**
 * Each recipient's own Email/Push choice per timesheet event. Server-only.
 * A saved row always wins. Without one, Push is on, and Email is on unless an earlier email
 * switch was off (the household's email switch for that event, or a caregiver's own
 * "Timesheet emails" switch). Those earlier switches were email-only and never turn Push off.
 */
import {
  eventsForRole, isCaregiverEvent,
  type ChannelPref, type TimesheetNotifyChannel, type TimesheetNotifyEvent, type TimesheetNotifyRole,
} from "@/lib/timesheet-notification-prefs";

type AnyDb = { from: (t: string) => any; rpc: (f: string, a: unknown) => any };

export interface NotifySettings {
  notify_ready: boolean;
  notify_reminder: boolean;
  notify_owner_submit: boolean;
  notify_correction: boolean;
  notify_approved: boolean;
}
export const DEFAULT_NOTIFY: NotifySettings = {
  notify_ready: true, notify_reminder: true, notify_owner_submit: true, notify_correction: true, notify_approved: true,
};
const LEGACY_SWITCH: Record<TimesheetNotifyEvent, keyof NotifySettings> = {
  submitted: "notify_owner_submit", resubmitted: "notify_owner_submit", ready: "notify_ready",
  reminder: "notify_reminder", correction: "notify_correction", approved: "notify_approved",
};

async function earlierSwitches(db: AnyDb, familyId: string, userId: string) {
  const [settings, link] = await Promise.all([
    db.from("timesheet_settings").select("notify_ready, notify_reminder, notify_owner_submit, notify_correction, notify_approved").eq("family_id", familyId).maybeSingle(),
    db.from("family_users").select("family_member_id").eq("family_id", familyId).eq("user_id", userId).maybeSingle(),
  ]);
  if (settings.error || link.error) throw new Error("Could not load notification preferences");
  let caregiverEmails = true;
  const memberId = link.data?.family_member_id as string | null | undefined;
  if (memberId) {
    const member = await db.from("family_members").select("timesheet_emails_enabled").eq("id", memberId).maybeSingle();
    if (member.error) throw new Error("Could not load notification preferences");
    caregiverEmails = member.data?.timesheet_emails_enabled !== false;
  }
  return { household: { ...DEFAULT_NOTIFY, ...((settings.data as Partial<NotifySettings> | null) ?? {}) }, caregiverEmails };
}

// Temporary 0109 → 0110 bridge. Only a missing RPC permits the old service path.
// If the table moves mid-request, retry the RPC after the Data API refreshes.
async function duringCutover(rpc: () => PromiseLike<any>, legacy: () => Promise<any>) {
  let result = await rpc();
  if (result.error?.code !== "PGRST202") return result;
  result = await legacy();
  if (!["42P01", "PGRST205"].includes(result.error?.code)) return result;
  for (const ms of [100, 300, 700, 1500]) {
    await new Promise(resolve => setTimeout(resolve, ms));
    result = await rpc();
    if (result.error?.code !== "PGRST202") break;
  }
  return result;
}
const LEGACY_TABLE = "timesheet_notification_preferences";

type SavedRow = { event: string; email: unknown; push: unknown };
async function savedRows(db: AnyDb, familyId: string, userId: string): Promise<SavedRow[]> {
  const saved = await duringCutover(
    () => db.rpc("read_timesheet_notification_prefs", { _family: familyId, _user: userId }),
    async () => db.from(LEGACY_TABLE).select("event, email, push").eq("family_id", familyId).eq("user_id", userId),
  );
  if (saved.error || !Array.isArray(saved.data)) throw new Error("Could not load notification preferences");
  return saved.data as SavedRow[];
}

/** Effective choices for one person in one household. Throws when they cannot be read. */
export async function resolveTimesheetPrefs<E extends TimesheetNotifyEvent>(
  db: AnyDb, familyId: string, userId: string, events: readonly E[],
): Promise<Record<E, ChannelPref>> {
  const rows = new Map<string, SavedRow>((await savedRows(db, familyId, userId)).map(r => [r.event, r]));
  const earlier = events.every(e => rows.has(e)) ? null : await earlierSwitches(db, familyId, userId);
  const out = {} as Record<E, ChannelPref>;
  for (const event of events) {
    const row = rows.get(event);
    if (row) out[event] = { email: row.email === true, push: row.push === true };
    else {
      const emailOn = earlier?.household[LEGACY_SWITCH[event]] !== false;
      out[event] = { email: emailOn && (!isCaregiverEvent(event) || earlier?.caregiverEmails !== false), push: true };
    }
  }
  return out;
}

/**
 * Does this person currently want any timesheet Push in this household (or, with null, in any of
 * their households)? Their choices are the consent that lets their signed-in iPhones register:
 * true = at least one Push is on (chosen, or still at its default), false = every Push is off,
 * null = no household applies. Only households where they may receive timesheet alerts count
 * (Timesheets on; owner, or an active Timesheet caregiver), so nothing else can cause an iOS
 * prompt or a registration. iOS permission is checked on the device, never here.
 */
export async function timesheetPushOptIn(admin: AnyDb, userId: string, familyId: string | null): Promise<boolean | null> {
  let query = admin.from("family_users").select("family_id, role").eq("user_id", userId);
  if (familyId) query = query.eq("family_id", familyId);
  const links = await query.limit(25);
  if (links.error) throw new Error("Could not load notification preferences");
  const { assertPushScope, PushError } = await import("@/lib/ios-push.server");
  const rows: { family_id: string; role: string }[] = [];
  for (const link of (links.data ?? []) as { family_id: string; role: string }[]) {
    try {
      await assertPushScope(admin, userId, link.family_id);
      rows.push(link);
    } catch (error) {
      // Not eligible here: skip. Anything unreadable gives no answer at all.
      if (!(error instanceof PushError) || error.code !== "forbidden") throw new Error("Could not load notification preferences");
    }
  }
  for (const link of rows) {
    const prefs = await resolveTimesheetPrefs(admin, link.family_id, userId, eventsForRole(link.role === "owner" ? "owner" : "caregiver"));
    if (Object.values<ChannelPref>(prefs).some(p => p.push)) return true;
  }
  return rows.length ? false : null;
}

export async function myTimesheetPushOptIn(userDb: AnyDb, userId: string, familyId: string | null) {
  const trusted = await userDb.rpc("session_trusted", {});
  if (trusted.error || trusted.data !== true) throw new Error("Trusted session required");
  const { adminDb } = await import("@/lib/timesheets.server");
  const admin = await adminDb();
  // Only someone who may receive timesheet alerts in this scope gets an answer that can register a device.
  // A named household is verified inside timesheetPushOptIn, like every household of the private workspace.
  if (familyId === null) {
    try { await (await import("@/lib/ios-push.server")).assertPushScope(admin, userId, null); }
    catch { return { wanted: null }; }
  }
  return { wanted: await timesheetPushOptIn(admin, userId, familyId) };
}

/** Stores the person's current choices as their own (never enabling anything), then applies the one change. */
export async function saveTimesheetPref(
  admin: AnyDb,
  input: { familyId: string; userId: string; role: TimesheetNotifyRole; event: TimesheetNotifyEvent; channel: TimesheetNotifyChannel; enabled: boolean },
) {
  const events = eventsForRole(input.role);
  const before = await resolveTimesheetPrefs(admin, input.familyId, input.userId, events);
  const changed = await duringCutover(
    () => admin.rpc("save_timesheet_notification_pref", {
      _family: input.familyId, _user: input.userId, _event: input.event,
      _channel: input.channel, _enabled: input.enabled, _seed: before,
    }),
    async () => {
      const seed = await admin.from(LEGACY_TABLE).upsert(
        events.map(event => ({ family_id: input.familyId, user_id: input.userId, event, ...before[event] })),
        { onConflict: "family_id,user_id,event", ignoreDuplicates: true },
      );
      if (seed.error) return seed;
      const update = await admin.from(LEGACY_TABLE)
        .update({ [input.channel]: input.enabled, updated_at: new Date().toISOString() })
        .eq("family_id", input.familyId).eq("user_id", input.userId).eq("event", input.event)
        .select("event").single();
      return { data: update.data?.event === input.event, error: update.error };
    },
  );
  if (changed.error || changed.data !== true) throw new Error("Could not save notification preferences");
  return { before, after: await resolveTimesheetPrefs(admin, input.familyId, input.userId, events) };
}

/** Verifies the caller really is this household's owner or Timesheet caregiver; the request never names a user. */
async function authorizedScope(userDb: AnyDb, userId: string, role: TimesheetNotifyRole, selectedFamilyId?: string) {
  const trusted = await userDb.rpc("session_trusted", {});
  if (trusted.error || trusted.data !== true) throw new Error("Trusted session required");
  const s = await import("@/lib/timesheets.server");
  if (role === "caregiver") {
    const me = await s.myCaregiver(userDb as never, userId, "read", selectedFamilyId);
    return { familyId: me.familyId, memberId: me.memberId as string | null };
  }
  const familyId = selectedFamilyId ?? await s.currentFamilyId(userDb as never, userId);
  await s.assertOwner(userDb as never, familyId, "read");
  return { familyId, memberId: null };
}

export async function readMyTimesheetPrefs(userDb: AnyDb, userId: string, input: { role: TimesheetNotifyRole; family_id?: string | undefined }) {
  const scope = await authorizedScope(userDb, userId, input.role, input.family_id);
  const { adminDb } = await import("@/lib/timesheets.server");
  return { prefs: await resolveTimesheetPrefs(await adminDb(), scope.familyId, userId, eventsForRole(input.role)) };
}

export async function writeMyTimesheetPref(
  userDb: AnyDb, userId: string,
  input: { role: TimesheetNotifyRole; family_id?: string | undefined; event: TimesheetNotifyEvent; channel: TimesheetNotifyChannel; enabled: boolean },
) {
  const scope = await authorizedScope(userDb, userId, input.role, input.family_id);
  const { adminDb } = await import("@/lib/timesheets.server");
  const admin = await adminDb();
  const { before, after } = await saveTimesheetPref(admin, { familyId: scope.familyId, userId, role: input.role, event: input.event, channel: input.channel, enabled: input.enabled });
  if (scope.memberId && input.channel === "email") {
    // Keep the caregiver's earlier all-emails switch in step: owners see it, and are told once when every email is off.
    const anyEmail = (p: Record<string, ChannelPref>) => Object.values(p).some(v => v.email);
    if (anyEmail(before) !== anyEmail(after)) {
      const { data: flipped, error } = await admin.from("family_members")
        .update({ timesheet_emails_enabled: anyEmail(after) })
        .eq("id", scope.memberId).eq("timesheet_emails_enabled", !anyEmail(after)).select("updated_at");
      if (error) throw new Error("Could not save notification preferences");
      if (!anyEmail(after) && flipped?.length) {
        const { notifyOwnersOptOut } = await import("@/lib/timesheet-notify.server");
        await notifyOwnersOptOut(scope.familyId, scope.memberId, flipped[0].updated_at ?? new Date().toISOString());
      }
    }
  }
  return { prefs: after };
}
