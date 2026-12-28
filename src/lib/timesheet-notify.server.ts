/**
 * Timesheet notifications (email, plus the iOS push for the same moment). Server-only. Every send is claimed first in
 * `timesheet_notifications` (unique family/kind/version/recipient), so retries
 * and repeated scheduler runs never send twice. Content is built only from the
 * timesheet row, its entries or its submission snapshot.
 */
import { sendTemplateEmail } from "@/lib/email-templates/send-email";
import { formatHours, hoursBetween } from "@/lib/timesheet-periods";
import { adminDb, ensureTimesheet, householdTimesheetsOn, loadEntries, loadPaySettings } from "@/lib/timesheets.server";
import { resolveTimesheetPrefs } from "@/lib/timesheet-notification-prefs.server";
import { OWNER_TIMESHEET_EVENTS, scheduledTimesheetMoments } from "@/lib/timesheet-notification-prefs";
import { hasFeature } from "@/lib/features";
import { timesheetEmailUrl } from "@/lib/caregiver-timesheet-links";

type AnyDb = { from: (t: string) => any; rpc: (f: string, a: unknown) => any; auth?: any };

const SITE_URL = "https://ourfamilycalendar.com";
const REMINDER_DELAY_MS = 24 * 3_600_000;

const fmtDate = (key: string, year = false) =>
  new Date(`${key}T12:00:00Z`).toLocaleDateString("en-US", {
    month: "short", day: "numeric", ...(year ? { year: "numeric" } : {}), timeZone: "UTC",
  });
const periodLabel = (s: { period_start: string; period_end: string }) =>
  `${fmtDate(s.period_start)} – ${fmtDate(s.period_end, true)}`;
const fmtTime = (iso: string, tz: string) =>
  new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: tz });
export function countedNotificationEntries<T extends { schedule_conflict_at?: string | null; schedule_conflict_reason?: string | null }>(entries: T[]) {
  return entries.filter(e => e.schedule_conflict_reason !== "excluded" && (e.schedule_conflict_reason === "suspected_duplicate" || !e.schedule_conflict_at));
}
type LeaveTotalsEntry = { actual_start: string; actual_end: string; sick_hours?: number | null; pto_hours?: number | null; schedule_conflict_at?: string | null; schedule_conflict_reason?: string | null };
/** Extra email lines when counted shifts carry Sick Time or PTO; empty otherwise so leave-free emails are unchanged. */
export function leaveEmailTotals(entries: LeaveTotalsEntry[]): { sickHours?: string; ptoHours?: string; payableHours?: string } {
  const counted = countedNotificationEntries(entries);
  const sick = counted.reduce((n, e) => n + Number(e.sick_hours ?? 0), 0), pto = counted.reduce((n, e) => n + Number(e.pto_hours ?? 0), 0);
  if (sick + pto <= 0) return {};
  const worked = counted.reduce((n, e) => n + hoursBetween(e.actual_start, e.actual_end), 0);
  return { ...(sick > 0 ? { sickHours: formatHours(sick) } : {}), ...(pto > 0 ? { ptoHours: formatHours(pto) } : {}), payableHours: formatHours(worked + sick + pto) };
}
const totalHours = (entries: { actual_start: string; actual_end: string; schedule_conflict_at?: string | null; schedule_conflict_reason?: string | null }[]) =>
  formatHours(countedNotificationEntries(entries).reduce((n, e) => n + hoursBetween(e.actual_start, e.actual_end), 0));

/** iOS push for the same timesheet moment. Independent of the email claim; a no-op while push is off. */
async function pushFor(kind: "ready" | "reminder" | "submitted" | "correction" | "approved", versionKey: string, t: { id: string; family_id: string; family_member_id: string }) {
  const { pushTimesheetEvent } = await import("@/lib/ios-push.server");
  await pushTimesheetEvent({ kind, versionKey, timesheet: { id: t.id, family_id: t.family_id, family_member_id: t.family_member_id } });
}
async function pushEnabled() {
  const config = (await import("@/lib/ios-push.server")).iosPushConfig();
  return !!config && !config.qa; // Scheduled ready/reminder work stays out of controlled QA.
}

async function emailForUser(admin: AnyDb, userId: string): Promise<string | null> {
  const { data } = await (admin as any).auth.admin.getUserById(userId);
  return (data?.user?.email as string | undefined) ?? null;
}

async function householdName(admin: AnyDb, familyId: string) {
  const { data } = await admin.from("families").select("name").eq("id", familyId).maybeSingle();
  return (data?.name as string | undefined) ?? "your family";
}

/** The caregiver's linked sign-in (and its email, when it has one), or null if she has no login. */
async function caregiverRecipient(admin: AnyDb, familyId: string, memberId: string, purpose?: "correction-reminder") {
  const [m, fu] = await Promise.all([
    admin.from("family_members").select("family_id, role, active, removed_at, timesheets_enabled").eq("id", memberId).maybeSingle(),
    admin.from("family_users").select("id, role, user_id").eq("family_id", familyId).eq("family_member_id", memberId).limit(1),
  ]);
  const userId = fu.data?.[0]?.user_id as string | undefined;
  if (!m.data || !m.data.active || m.data.removed_at || !userId) return null;
  // A correction can remain open after the owner disables this caregiver's Timesheets.
  if (purpose === "correction-reminder") {
    const link = fu.data[0];
    if (m.error || fu.error || m.data.family_id !== familyId || m.data.role !== "caregiver" ||
        m.data.timesheets_enabled !== true || link.role !== "viewer" || !link.id) return null;
    const profile = await admin.from("babysitter_access_profiles").select("family_user_id")
      .eq("family_user_id", link.id).eq("family_id", familyId).maybeSingle();
    if (profile.error || !profile.data) return null;
  }
  return { userId, email: await emailForUser(admin, userId) };
}

async function ownerRecipients(admin: AnyDb, familyId: string): Promise<{ userId: string; email: string | null }[]> {
  const { data } = await admin.from("family_users").select("user_id").eq("family_id", familyId).eq("role", "owner");
  const out: { userId: string; email: string | null }[] = [];
  for (const r of data ?? []) out.push({ userId: r.user_id, email: await emailForUser(admin, r.user_id) });
  return out;
}

/** Claim → send → mark. Returns false when this exact notification was already handled. */
async function claimAndSend(
  admin: AnyDb,
  row: { family_id: string; timesheet_id?: string | null; family_member_id?: string | null; kind: string; version_key: string; recipient: string },
  template: string,
  templateData: Record<string, unknown>,
): Promise<boolean> {
  // Household Timesheets off: nothing is claimed or sent. Scheduled paths already
  // gate on this; inline hooks (submitted/reviewed/opt-out) route through here too.
  if (!(await householdTimesheetsOn(row.family_id))) return false;
  const ins = await admin.from("timesheet_notifications").insert({ ...row, status: "claimed" }).select("id").single();
  if (ins.error) {
    if (ins.error.code === "23505") return false;
    throw new Error(ins.error.message);
  }
  const id = ins.data.id as string;
  try {
    const result = await sendTemplateEmail(template, row.recipient, {
      templateData,
      idempotencyKey: `ts-${row.kind}-${row.version_key}-${row.recipient}`,
    });
    await admin.from("timesheet_notifications").update({ status: result.sent ? "sent" : "suppressed" }).eq("id", id);
    return result.sent;
  } catch (error) {
    // Release the claim so a later run (scheduled kinds) can retry.
    await admin.from("timesheet_notifications").delete().eq("id", id);
    throw error;
  }
}

/* ------------------------------------------------------------ inline hooks */

/** After a caregiver submits/resubmits. Each owner's own Email/Push choice decides delivery. Never throws. */
export async function notifyTimesheetSubmitted(timesheetId: string) {
  try {
    const admin = await adminDb();
    const { data: t } = await admin.from("timesheets").select("*").eq("id", timesheetId).single();
    if (!t || t.status !== "submitted") return;
    // A sheet that was reviewed before is coming back after requested corrections.
    const event = t.reviewed_at ? "resubmitted" : "submitted";
    await pushFor("submitted", `${t.id}:${t.submitted_at}`, t);
    for (const owner of await ownerRecipients(admin, t.family_id)) {
      if (!owner.email || !(await resolveTimesheetPrefs(admin, t.family_id, owner.userId, [event]))[event].email) continue;
      await claimAndSend(
        admin,
        { family_id: t.family_id, timesheet_id: t.id, kind: "submitted", version_key: `${t.id}:${t.submitted_at}`, recipient: owner.email },
        "timesheet-submitted",
        {
          caregiverName: t.snapshot?.caregiver_name ?? t.caregiver_name,
          periodLabel: periodLabel(t),
          url: `${SITE_URL}/activities?tab=timesheets&timesheet=${t.id}`,
        },
      );
    }
  } catch (e) {
    console.error("[timesheet-notify] submitted email failed", e instanceof Error ? e.message : e);
  }
}

/** After an owner approves or requests a correction. The caregiver's own choice decides delivery. Never throws. */
export async function notifyTimesheetReviewed(timesheetId: string) {
  try {
    const admin = await adminDb();
    const { data: t } = await admin.from("timesheets").select("*").eq("id", timesheetId).single();
    if (!t) return;
    const isApproved = t.status === "approved";
    if (!isApproved && t.status !== "needs_correction") return;
    const event = isApproved ? "approved" : "correction";
    await pushFor(event, `${t.id}:${t.reviewed_at}`, t);
    const who = await caregiverRecipient(admin, t.family_id, t.family_member_id);
    if (!who?.email || !(await resolveTimesheetPrefs(admin, t.family_id, who.userId, [event]))[event].email) return;
    await claimAndSend(
      admin,
      {
        family_id: t.family_id, timesheet_id: t.id, family_member_id: t.family_member_id,
        kind: event, version_key: `${t.id}:${t.reviewed_at}`, recipient: who.email,
      },
      isApproved ? "timesheet-approved" : "timesheet-correction",
      isApproved
        ? { periodLabel: periodLabel(t), totalHours: totalHours(t.snapshot?.entries ?? []), ...leaveEmailTotals(t.snapshot?.entries ?? []) }
        : { periodLabel: periodLabel(t), note: t.parent_note, url: timesheetEmailUrl(t.family_id, t.period_start) },
    );
  } catch (e) {
    console.error("[timesheet-notify] review email failed", e instanceof Error ? e.message : e);
  }
}

/** Caregiver turned timesheet emails off: tell owners once per transition. Never throws. */
export async function notifyOwnersOptOut(familyId: string, memberId: string, changedAt: string) {
  try {
    const admin = await adminDb();
    const { data: m } = await admin.from("family_members").select("name").eq("id", memberId).single();
    const name = await householdName(admin, familyId);
    for (const { userId, email } of await ownerRecipients(admin, familyId)) {
      if (!email) continue;
      // No separate opt-out event exists. Respect each owner's overall timesheet email choice.
      const prefs = await resolveTimesheetPrefs(admin, familyId, userId, OWNER_TIMESHEET_EVENTS);
      if (!OWNER_TIMESHEET_EVENTS.some(event => prefs[event].email)) continue;
      await claimAndSend(
        admin,
        { family_id: familyId, family_member_id: memberId, kind: "opt_out", version_key: `${memberId}:${changedAt}`, recipient: email },
        "timesheet-emails-off",
        { caregiverName: m?.name, householdName: name },
      );
    }
  } catch (e) {
    console.error("[timesheet-notify] opt-out email failed", e instanceof Error ? e.message : e);
  }
}

/* --------------------------------------------------------------- scheduler */

const REMINDER_WINDOW_MS = 72 * 3_600_000;

/**
 * Hourly. "Pay period ending" is due from 6 PM household time on the period's final day; the
 * reminder 24 hours later while the sheet is still unsubmitted (and 24 hours after a correction
 * request). Timing comes from the period or the review itself, never from an earlier email, and
 * each caregiver's own Email/Push choice is applied per event. Claims and the push outbox make
 * repeated runs send nothing twice.
 */
export async function runTimesheetNotifications(now = new Date()) {
  const admin = await adminDb();
  let ready = 0;
  let reminders = 0;
  const failures: string[] = [];
  const pushOn = await pushEnabled();
  const wanted = (who: { email: string | null }, pref: { email: boolean; push: boolean }) =>
    ({ email: !!who.email && pref.email, push: pushOn && pref.push });
  type Sheet = { id: string; family_id: string; family_member_id: string; period_start: string; period_end: string };
  const remind = async (t: Sheet, source: string, who: { email: string | null }, want: { email: boolean; push: boolean }) => {
    if (want.push) await pushFor("reminder", source, t);
    if (!want.email || !who.email) return;
    const sent = await claimAndSend(
      admin,
      { family_id: t.family_id, timesheet_id: t.id, family_member_id: t.family_member_id, kind: "reminder", version_key: source, recipient: who.email },
      "timesheet-reminder",
      { householdName: await householdName(admin, t.family_id), periodLabel: periodLabel(t), url: timesheetEmailUrl(t.family_id, t.period_start) },
    );
    if (sent) reminders++;
  };
  /** The period's sheet, only while it is still an unsubmitted draft with counted shifts. */
  const openDraft = async (familyId: string, memberId: string, offset: number) => {
    const { sheet, timeZone } = await ensureTimesheet(admin, familyId, memberId, offset);
    if (sheet.status !== "draft") return null;
    const entries = countedNotificationEntries(await loadEntries(admin, sheet.id, timeZone));
    return entries.length === 0 ? null : { sheet: { ...sheet, family_id: familyId, family_member_id: memberId } as Sheet, entries };
  };

  const { data: links, error } = await admin
    .from("family_users")
    .select("family_id, family_member_id, family_members!inner(role, active, removed_at, timesheets_enabled)")
    .not("family_member_id", "is", null);
  if (error) throw new Error(error.message);

  for (const l of links ?? []) {
    const m = l.family_members;
    if (!m || m.role !== "caregiver" || !m.active || m.removed_at || !m.timesheets_enabled) continue;
    // Entitlement off: skip before any draft creation or email; data untouched.
    if (!hasFeature("timesheets", { familyId: l.family_id }) || !(await householdTimesheetsOn(l.family_id))) continue;
    try {
      const who = await caregiverRecipient(admin, l.family_id, l.family_member_id);
      if (!who) continue;
      const prefs = await resolveTimesheetPrefs(admin, l.family_id, who.userId, ["ready", "reminder"]);
      const wantReady = wanted(who, prefs.ready);
      const wantReminder = wanted(who, prefs.reminder);
      if (!wantReady.email && !wantReady.push && !wantReminder.email && !wantReminder.push) continue;
      const pay = await loadPaySettings(admin, l.family_id);
      const moments = scheduledTimesheetMoments(pay.settings, pay.timeZone, now);

      if (moments.readyOffset !== null && (wantReady.email || wantReady.push)) {
        const open = await openDraft(l.family_id, l.family_member_id, moments.readyOffset);
        if (open) {
          const { sheet, entries } = open;
          if (wantReady.push) await pushFor("ready", sheet.id, sheet);
          if (wantReady.email && who.email) {
            const scheduled = entries.reduce(
              (n: number, e: any) => n + (e.scheduled_start && e.scheduled_end ? hoursBetween(e.scheduled_start, e.scheduled_end) : 0), 0,
            );
            const sent = await claimAndSend(
              admin,
              { family_id: l.family_id, timesheet_id: sheet.id, family_member_id: l.family_member_id, kind: "ready", version_key: sheet.id, recipient: who.email },
              "timesheet-ready",
              {
                householdName: await householdName(admin, l.family_id), periodLabel: periodLabel(sheet),
                scheduledHours: scheduled > 0 ? formatHours(scheduled) : undefined, url: timesheetEmailUrl(l.family_id, sheet.period_start),
              },
            );
            if (sent) ready++;
          }
        }
      }

      if (moments.reminderDue && (wantReminder.email || wantReminder.push)) {
        const open = await openDraft(l.family_id, l.family_member_id, -1);
        if (open) await remind(open.sheet, `ready:${open.sheet.id}`, who, wantReminder);
      }
    } catch (e) {
      failures.push(e instanceof Error ? e.message : "unknown");
    }
  }

  // Correction reminders: 24 hours after the request, only while that exact request is still open.
  const { data: corrections, error: dueErr } = await admin
    .from("timesheets")
    .select("*")
    .eq("status", "needs_correction")
    .lt("reviewed_at", new Date(now.getTime() - REMINDER_DELAY_MS).toISOString())
    .gt("reviewed_at", new Date(now.getTime() - REMINDER_WINDOW_MS).toISOString());
  if (dueErr) throw new Error(dueErr.message);
  for (const t of corrections ?? []) {
    if (!hasFeature("timesheets", { familyId: t.family_id }) || !(await householdTimesheetsOn(t.family_id))) continue;
    try {
      const who = await caregiverRecipient(admin, t.family_id, t.family_member_id, "correction-reminder");
      if (!who) continue;
      const want = wanted(who, (await resolveTimesheetPrefs(admin, t.family_id, who.userId, ["reminder"])).reminder);
      await remind(t, `correction:${t.id}:${t.reviewed_at}`, who, want);
    } catch (e) {
      failures.push(e instanceof Error ? e.message : "unknown");
    }
  }

  await (await import("@/lib/ios-push.server")).maintainIosPush();
  if (failures.length) throw new Error(`${failures.length} timesheet notification(s) failed: ${failures[0]}`);
  return { ready, reminders };
}
