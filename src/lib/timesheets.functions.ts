import { requireVerifiedAccount } from "@/lib/guest-access-middleware";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { hoursBetween, type PaySettings, type TimesheetStatus } from "@/lib/timesheet-periods";
import { timesheetPeriodOffset } from "@/lib/caregiver-timesheet-links";

type AnyDb = { from: (t: string) => any; rpc: (f: string, a: unknown) => any };

export interface TimesheetEntry {
  id: string;
  event_id: string | null;
  work_date: string;
  scheduled_title: string | null;
  scheduled_start: string | null;
  scheduled_end: string | null;
  actual_start: string;
  actual_end: string;
  actual_start_local: string;
  actual_end_local: string;
  is_manual: boolean;
  note: string | null;
  /** hours already paid for this shift; tracked apart from worked hours */
  paid_hours?: number | null;
  paid_note?: string | null;
  /** Sick Time / PTO hours for this shift; stored apart from worked hours */
  sick_hours?: number | null;
  pto_hours?: number | null;
  /** set when a household Owner adjusted this entry during review */
  owner_edited_at?: string | null;
  actual_time_confirmed?: boolean;
  /** frozen at caregiver submission: caregiver-confirmed Actual differed from Scheduled */
  caregiver_adjusted?: boolean;
  /** set when a shift move left this entry conflicting; blocks submission until resolved */
  schedule_conflict_at?: string | null;
  occurrence_key?: string | null;
  /** moved | duplicate_of_finalized | suspected_duplicate | acknowledged | excluded */
  schedule_conflict_reason?: string | null;
}

/** Suspected relationships stay counted while review-blocked; proven duplicates do not. */
export function countsTowardTotals(e: Pick<TimesheetEntry, "schedule_conflict_at" | "schedule_conflict_reason">): boolean {
  if (e.schedule_conflict_reason === "excluded") return false;
  return e.schedule_conflict_reason === "suspected_duplicate" || !e.schedule_conflict_at;
}

type LeaveHours = Pick<TimesheetEntry, "sick_hours" | "pto_hours">;
const num = (v: number | null | undefined) => (v == null ? 0 : Number(v) || 0);
/** Sick Time + PTO hours recorded on one shift. */
export const entryLeaveHours = (e: LeaveHours) => num(e.sick_hours) + num(e.pto_hours);
/** Payable hours for one shift: worked + Sick Time + PTO. */
export const entryPayableHours = (e: LeaveHours & Pick<TimesheetEntry, "actual_start" | "actual_end">) =>
  hoursBetween(e.actual_start, e.actual_end) + entryLeaveHours(e);

/** Period totals over the entries that count: worked, Sick Time, PTO and total payable hours. */
export function timesheetHourTotals(
  entries: readonly (LeaveHours & Pick<TimesheetEntry, "actual_start" | "actual_end" | "schedule_conflict_at" | "schedule_conflict_reason">)[],
) {
  const counted = entries.filter(countsTowardTotals);
  const worked = counted.reduce((n, e) => n + hoursBetween(e.actual_start, e.actual_end), 0);
  const sick = counted.reduce((n, e) => n + num(e.sick_hours), 0);
  const pto = counted.reduce((n, e) => n + num(e.pto_hours), 0);
  return { worked, sick, pto, payable: worked + sick + pto, hasLeave: sick + pto > 0 };
}

/**
 * Paid-hours summary. "Already paid" and "Remaining unpaid" use only the entries that count
 * toward the actual-hours total; payments recorded on shifts with an unresolved schedule
 * conflict are reported separately so they are neither lost nor subtracted from counted hours.
 */
export function paidSummaryTotals(
  entries: readonly Pick<TimesheetEntry, "paid_hours" | "schedule_conflict_at" | "schedule_conflict_reason" | "sick_hours" | "pto_hours">[],
  total: number,
) {
  const hours = (list: typeof entries) => list.reduce((n, e) => n + (e.paid_hours != null ? Number(e.paid_hours) : 0), 0);
  const counted = entries.filter(countsTowardTotals);
  const conflicted = entries.filter((e) => !!e.schedule_conflict_at && !countsTowardTotals(e));
  const paid = hours(counted);
  const conflictPaid = hours(conflicted);
  return {
    show: counted.some((e) => e.paid_hours != null) || conflictPaid > 0,
    paid,
    // `total` is worked hours; leave on counted shifts is payable too
    remaining: Math.max(0, total + counted.reduce((n, e) => n + entryLeaveHours(e), 0) - paid),
    conflictPaid,
  };
}

/** Fully paid entries are read-only to caregivers; partial and zero payments stay editable. */
export function timesheetEntryFullyPaid(entry: Pick<TimesheetEntry, "paid_hours" | "actual_start" | "actual_end" | "sick_hours" | "pto_hours">): boolean {
  const paid = Number(entry.paid_hours ?? 0);
  return paid > 0 && paid + 0.005 >= entryPayableHours(entry);
}

export interface TimesheetView {
  id: string;
  caregiver_name: string;
  period_start: string;
  period_end: string;
  status: TimesheetStatus;
  parent_note: string | null;
  submitted_at: string | null;
  time_zone: string;
  entries: TimesheetEntry[];
  /** finalized by a household Owner for a caregiver without sign-in access */
  owner_managed?: boolean;
  /** whole period falls before the caregiver's Timesheet start date: read-only, never actionable */
  before_start?: boolean;
  /** The period contains today in the household time zone (never an ended or future period) */
  is_current?: boolean;
  /** Caregiver only: future pay period preview built from scheduled shifts; nothing is persisted */
  upcoming?: boolean;
  /** Household Timesheets switched off: history only, no edits or submissions */
  read_only?: boolean;
  /** Leave types the household Owner turned on for this caregiver */
  leave?: { sick: boolean; pto: boolean };
}

const hhmm = z.string().regex(/^\d{2}:\d{2}$/);
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/* ------------------------------------------------------------- pay settings */

export const getPaySettings = createServerFn({ method: "GET" })
  .middleware([requireVerifiedAccount])
  .handler(async ({ context }): Promise<PaySettings & { time_zone: string }> => {
    const s = await import("@/lib/timesheets.server");
    const db = context.supabase as unknown as AnyDb;
    const familyId = await s.currentFamilyId(db, context.userId);
    await s.assertOwner(db, familyId, "read"); // owner + centralized Timesheet entitlement
    const { settings, timeZone } = await s.loadPaySettings(await s.adminDb(), familyId);
    return { ...settings, time_zone: timeZone };
  });

export const savePaySettings = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) =>
    z.object({
      frequency: z.enum(["weekly", "biweekly", "semimonthly", "monthly"]),
      anchor_date: dateKey,
      semimonthly_first_end: z.number().int().min(1).max(27),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const db = context.supabase as unknown as AnyDb;
    const familyId = await s.currentFamilyId(db, context.userId);
    await s.assertOwner(db, familyId);
    const admin = await s.adminDb();
    const { payPeriodFor } = await import("@/lib/timesheet-periods");
    const validated = [];
    for (let from = 0; ; from += 500) {
      const { data: sheets, error: readError } = await admin.from("timesheets")
        .select("id, period_start, period_end").eq("family_id", familyId).order("id").range(from, from + 499);
      if (readError) throw new Error("Could not verify timesheet history. Schedule was not changed.");
      for (const sheet of sheets ?? []) {
        const proposed = payPeriodFor(data, sheet.period_start);
        validated.push({ id: sheet.id, start: sheet.period_start, end: sheet.period_end,
          proposed_start: proposed.start, proposed_end: proposed.end });
      }
      if ((sheets ?? []).length < 500) break;
    }
    const { error } = await admin.rpc("save_timesheet_schedule_atomic", {
      _family: familyId, _settings: data, _validated_periods: validated,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/* ---------------------------------------------------------------- caregiver */

/** Caregivers may preview upcoming pay periods starting within this many days. */
const UPCOMING_WINDOW_DAYS = 56;

export const getMyTimesheet = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) =>
    z.object({ family_id: z.string().uuid().optional(), offset: z.number().int().min(-60).max(12), period_start: dateKey.optional(), work_date: dateKey.optional() }).parse(d),
  )
  .handler(async ({ data, context }): Promise<TimesheetView & { offset: number; can_next: boolean }> => {
    const s = await import("@/lib/timesheets.server");
    const { payPeriodFor, addDaysKey, periodIsCurrent } = await import("@/lib/timesheet-periods");
    const me = await s.myCaregiver(context.supabase as unknown as AnyDb, context.userId, "read", data.family_id);
    const admin = await s.adminDb();
    const active = await s.householdTimesheetsOn(me.familyId);
    const { settings, timeZone: tz } = await s.loadPaySettings(admin, me.familyId);
    const today = s.todayKey(tz);
    const limit = addDaysKey(today, UPCOMING_WINDOW_DAYS);
    const inWindow = (o: number) => (active || o <= 0) && payPeriodFor(settings, today, o).start <= limit;
    let offset = data.offset;
    // Log Hours: open the period containing a shift date, preferring persisted historical boundaries.
    if (data.work_date && !data.period_start) {
      const { data: containing, error } = await admin.from("timesheets").select("period_start")
        .eq("family_id", me.familyId).eq("family_member_id", me.memberId)
        .lte("period_start", data.work_date).gte("period_end", data.work_date).maybeSingle();
      if (error) throw new Error("Could not load the timesheet for this shift");
      data = { ...data, period_start: containing?.period_start ?? payPeriodFor(settings, data.work_date).start };
    }
    if (data.period_start) {
      const resolved = timesheetPeriodOffset(settings, today, data.period_start);
      // Historical boundaries survive schedule changes. Identity was verified
      // above; this lookup still binds both household AND caregiver member.
      const { data: linked, error } = await admin.from("timesheets").select("*")
        .eq("family_id", me.familyId).eq("family_member_id", me.memberId).eq("period_start", data.period_start).maybeSingle();
      if (error) throw new Error("Could not load the linked timesheet");
      if (linked && (resolved === null || payPeriodFor(settings, today, resolved).end !== linked.period_end)) {
        const startDate = await s.timesheetStartDate(admin, me.memberId);
        const frozen = linked.status === "closed" && linked.snapshot?.entries;
        return { ...linked, leave: me.leave, offset: resolved ?? 0, can_next: false, read_only: !active, is_current: periodIsCurrent(linked, today),
          time_zone: frozen ? linked.snapshot.time_zone ?? tz : tz,
          before_start: !!startDate && linked.period_end < startDate,
          entries: frozen ? linked.snapshot.entries : await s.loadEntries(admin, linked.id, tz) };
      }
      if (resolved === null) throw new Error("The linked pay period is not available for this household");
      offset = resolved;
      if (offset > 0 && !inWindow(offset)) throw new Error("The linked pay period is outside the available preview window");
    }
    if (offset > 0 && !inWindow(offset)) offset = 0;
    const can_next = inWindow(offset + 1);

    if (offset > 0) {
      // Read-only upcoming preview: never creates or updates timesheets/entries.
      const period = payPeriodFor(settings, today, offset);
      const startDate = await s.timesheetStartDate(admin, me.memberId);
      const shifts = (await s.scheduledShifts(admin, me.familyId, me.memberId, period, tz))
        .filter((sh) => !startDate || sh.work_date >= startDate);
      return {
        id: `upcoming:${period.start}`, caregiver_name: me.name, period_start: period.start, period_end: period.end,
        status: "draft", parent_note: null, submitted_at: null, time_zone: tz, leave: me.leave, offset, can_next, upcoming: true,
        entries: shifts.map((sh) => ({
          id: `upcoming:${sh.work_date}:${sh.start}`, event_id: null, work_date: sh.work_date, scheduled_title: null,
          scheduled_start: sh.start, scheduled_end: sh.end, actual_start: sh.start, actual_end: sh.end,
          actual_start_local: s.localHHmm(sh.start, tz), actual_end_local: s.localHHmm(sh.end, tz),
          is_manual: false, note: null,
        })),
      };
    }

    if (!active) {
      // Switched off: read existing history only — never create or refresh time cards.
      const period = payPeriodFor(settings, today, offset);
      const { data: old } = await admin.from("timesheets").select("*").eq("family_member_id", me.memberId).eq("period_start", period.start).maybeSingle();
      if (!old) {
        return {
          id: `none:${period.start}`, caregiver_name: "", period_start: period.start, period_end: period.end,
          status: "draft", parent_note: null, submitted_at: null, time_zone: tz, leave: me.leave, offset, can_next, entries: [], read_only: true, is_current: periodIsCurrent({ period_start: period.start, period_end: period.end }, today),
        };
      }
      const snap = old.snapshot?.entries && old.status !== "draft" && old.status !== "needs_correction";
      return {
        ...old, leave: me.leave, offset, can_next, read_only: true, is_current: periodIsCurrent(old, today), time_zone: snap ? old.snapshot.time_zone ?? tz : tz,
        entries: snap ? old.snapshot.entries : await s.loadEntries(admin, old.id, tz),
      };
    }

    const { sheet, timeZone, startDate } = await s.ensureTimesheet(admin, me.familyId, me.memberId, offset);
    const fresh = (await admin.from("timesheets").select("*").eq("id", sheet.id).single()).data;
    const closed = fresh.status === "closed" && fresh.snapshot?.entries;
    return {
      ...fresh, leave: me.leave, offset, can_next, is_current: periodIsCurrent(fresh, today), time_zone: closed ? fresh.snapshot.time_zone ?? timeZone : timeZone,
      before_start: !!startDate && fresh.period_end < startDate,
      entries: closed ? fresh.snapshot.entries : await s.loadEntries(admin, sheet.id, timeZone),
    };
  });

const paidInput = {
  paid_hours: z.number().min(0).max(48).nullable().optional(),
  paid_note: z.string().max(300).nullable().optional(),
};

/** Optional Sick Time / PTO hours; omitted values keep what is stored. `no_work` records a full-day leave. */
const leaveInput = {
  sick_hours: z.number().min(0).max(24).optional(),
  pto_hours: z.number().min(0).max(24).optional(),
  no_work: z.boolean().optional(),
};
type LeaveInput = { sick_hours?: number | undefined; pto_hours?: number | undefined; no_work?: boolean | undefined };
const round2 = (n: number) => Math.round(n * 100) / 100;
function leavePatch(d: LeaveInput) {
  const sick = d.sick_hours == null ? null : round2(d.sick_hours);
  const pto = d.pto_hours == null ? null : round2(d.pto_hours);
  if (d.no_work && (sick ?? 0) + (pto ?? 0) <= 0) throw new Error("Add Sick Time or PTO hours for a shift that wasn't worked");
  return { sick, pto };
}
/** Worked end instant: a not-worked shift ends where it starts; otherwise end <= start is overnight. */
function workedEnd(start: Date, end: Date, noWork: boolean | undefined) {
  if (noWork) return new Date(start.getTime());
  return end <= start ? new Date(end.getTime() + 86_400_000) : end;
}

/** Paid hours are stored apart from worked time and may never exceed payable hours (worked + leave). */
function paidPatch(d: { paid_hours?: number | null | undefined; paid_note?: string | null | undefined }, start: Date, end: Date, leave = 0) {
  if (d.paid_hours == null) return { paid_hours: null, paid_note: null };
  const worked = (end.getTime() - start.getTime()) / 3_600_000 + leave;
  const paid = Math.round(d.paid_hours * 100) / 100;
  if (paid < 0 || paid > Math.round(worked * 100) / 100 + 0.005) throw new Error(leave > 0 ? "Paid hours can't exceed payable hours" : "Paid hours can't exceed hours worked");
  return { paid_hours: paid, paid_note: d.paid_note?.trim() || null };
}

export const saveTimesheetEntry = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) =>
    z.object({
      family_id: z.string().uuid().optional(),
      timesheet_id: z.string().uuid(),
      entry_id: z.string().uuid().nullable(),
      work_date: dateKey,
      start: hhmm,
      end: hhmm,
      note: z.string().max(500).nullable(),
      ...paidInput,
      ...leaveInput,
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const me = await s.myCaregiver(context.supabase as unknown as AnyDb, context.userId, "write", data.family_id);
    const admin = await s.adminDb();
    const sheet = await s.editableSheet(admin, me.memberId, data.timesheet_id);
    if (data.work_date < sheet.period_start || data.work_date > sheet.period_end) {
      throw new Error("Pick a date inside this pay period");
    }
    const { timeZone } = await s.loadPaySettings(admin, me.familyId);
    const start = s.zonedInstant(data.work_date, data.start, timeZone);
    const end = workedEnd(start, s.zonedInstant(data.work_date, data.end, timeZone), data.no_work);
    const note = data.note?.trim() || null;
    const leave = leavePatch(data);
    if (data.paid_hours !== undefined || data.paid_note !== undefined) {
      throw new Error("Only household owners can change payments");
    }
    // Locked RPC: household advisory lock + parent row lock before any entry write.
    const { error } = await admin.rpc("save_timesheet_entry_atomic", {
      _family: me.familyId, _sheet: sheet.id, _entry: data.entry_id, _actor: context.userId, _member: me.memberId,
      _work_date: data.work_date, _start: start.toISOString(), _end: end.toISOString(),
      _note: note, _paid_hours: null, _paid_note: null,
      _sick_hours: leave.sick, _pto_hours: leave.pto,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const deleteManualEntry = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ family_id: z.string().uuid().optional(),
      timesheet_id: z.string().uuid(), entry_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const me = await s.myCaregiver(context.supabase as unknown as AnyDb, context.userId, "write", data.family_id);
    const admin = await s.adminDb();
    const sheet = await s.editableSheet(admin, me.memberId, data.timesheet_id);
    const { error } = await admin.rpc("delete_timesheet_entry_atomic", {
      _family: me.familyId, _sheet: sheet.id, _entry: data.entry_id, _actor: context.userId, _member: me.memberId,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Removes one shift from a timesheet only; generated rows stay excluded so refreshes never regenerate them. */
export const removeTimesheetEntry = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ family_id: z.string().uuid().optional(),
      timesheet_id: z.string().uuid(), entry_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const me = await s.myCaregiver(context.supabase as unknown as AnyDb, context.userId, "write", data.family_id);
    const admin = await s.adminDb();
    const sheet = await s.editableSheet(admin, me.memberId, data.timesheet_id);
    const { error } = await admin.rpc("remove_timesheet_entry_atomic", {
      _family: me.familyId, _sheet: sheet.id, _entry: data.entry_id, _actor: context.userId, _member: me.memberId,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Owner removes one shift from a submitted timesheet during review. */
export const ownerRemoveEntry = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ timesheet_id: z.string().uuid(), entry_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const db = context.supabase as unknown as AnyDb;
    const familyId = await s.currentFamilyId(db, context.userId);
    await s.assertOwner(db, familyId);
    const admin = await s.adminDb();
    const { error } = await admin.rpc("remove_timesheet_entry_atomic", {
      _family: familyId, _sheet: data.timesheet_id, _entry: data.entry_id, _actor: context.userId, _member: null,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Caregiver explicitly resolves a moved-shift conflict on their own editable sheet. */
export const resolveShiftConflict = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ family_id: z.string().uuid().optional(),
      timesheet_id: z.string().uuid(), entry_id: z.string().uuid(), action: z.enum(["keep", "discard"]) }).parse(d))
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const me = await s.myCaregiver(context.supabase as unknown as AnyDb, context.userId, "write", data.family_id);
    const admin = await s.adminDb();
    const sheet = await s.editableSheet(admin, me.memberId, data.timesheet_id);
    const { error } = await admin.rpc("resolve_timesheet_conflict_atomic", {
      _family: me.familyId, _sheet: sheet.id, _entry: data.entry_id, _actor: context.userId, _member: me.memberId, _action: data.action,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const submitTimesheet = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ family_id: z.string().uuid().optional(), timesheet_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const me = await s.myCaregiver(context.supabase as unknown as AnyDb, context.userId, "write", data.family_id);
    const admin = await s.adminDb();
    const sheet = await s.editableSheet(admin, me.memberId, data.timesheet_id);
    // Pick up calendar changes made outside the app's event saves (e.g. Google sync) first.
    await s.reconcileShiftTimesheets(admin, me.familyId, [me.memberId]);
    const { error } = await admin.rpc("transition_timesheet_atomic", {
      _family: me.familyId, _sheet: sheet.id, _actor: context.userId, _action: "submit", _member: me.memberId,
    });
    if (error) throw new Error(error.message);
    const { notifyTimesheetSubmitted } = await import("@/lib/timesheet-notify.server");
    await notifyTimesheetSubmitted(sheet.id);
    return { ok: true };
  });

/** Caregiver nav badge: ended-period drafts + needs-correction sheets. Server-authoritative. */
export const countMyTimesheetActions = createServerFn({ method: "GET" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d?: { family_id?: string }) => z.object({ family_id: z.string().uuid().optional() }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<{ count: number }> => {
    const s = await import("@/lib/timesheets.server");
    let me: { familyId: string; memberId: string };
    try {
      me = await s.myCaregiver(context.supabase as unknown as AnyDb, context.userId, "write", data.family_id);
    } catch {
      return { count: 0 };
    }
    const admin = await s.adminDb();
    const { timeZone } = await s.loadPaySettings(admin, me.familyId);
    const today = s.todayKey(timeZone);
    const startDate = await s.timesheetStartDate(admin, me.memberId);
    const { data: sheets, error } = await admin
      .from("timesheets")
      .select("status, period_end")
      .eq("family_member_id", me.memberId)
      .in("status", ["draft", "needs_correction"]);
    if (error) throw new Error(error.message);
    const count = (sheets ?? []).filter((t: any) => !startDate || t.period_end >= startDate).filter(
      (t: any) => t.status === "needs_correction" || (t.status === "draft" && t.period_end < today),
    ).length;
    return { count };
  });

/** Caregiver's own submitted / sent-back / finalized time cards for one household (summaries only). */
export const listMyTimesheets = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d?: { family_id?: string }) => z.object({ family_id: z.string().uuid().optional() }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<{ id: string; period_start: string; period_end: string; status: string; submitted_at: string | null; hours: number }[]> => {
    const s = await import("@/lib/timesheets.server");
    const { hoursBetween } = await import("@/lib/timesheet-periods");
    const me = await s.myCaregiver(context.supabase as unknown as AnyDb, context.userId, "read", data.family_id);
    const admin = await s.adminDb();
    const { timeZone } = await s.loadPaySettings(admin, me.familyId);
    const { data: rows, error } = await admin.from("timesheets").select("id, period_start, period_end, status, submitted_at, snapshot")
      .eq("family_id", me.familyId).eq("family_member_id", me.memberId)
      .in("status", ["submitted", "needs_correction", "approved", "closed"])
      .order("period_start", { ascending: false }).limit(40);
    if (error) throw new Error("Could not load timesheets");
    return Promise.all((rows ?? []).map(async (t: any) => {
      const entries = (t.status === "needs_correction" ? await s.loadEntries(admin, t.id, timeZone) : t.snapshot?.entries ?? []) as TimesheetEntry[];
      const hours = entries.filter(countsTowardTotals).reduce((n, e) => n + hoursBetween(e.actual_start, e.actual_end), 0);
      return { id: t.id, period_start: t.period_start, period_end: t.period_end, status: t.status, submitted_at: t.submitted_at ?? null, hours };
    }));
  });

/* -------------------------------------------------------------------- owner */

/** Owner badge: number of timesheets awaiting review (status = submitted). 0 for non-owners. */
export const countPendingTimesheets = createServerFn({ method: "GET" })
  .middleware([requireVerifiedAccount])
  .handler(async ({ context }): Promise<{ count: number }> => {
    const s = await import("@/lib/timesheets.server");
    const { hasFeature } = await import("@/lib/features");
    const db = context.supabase as unknown as AnyDb;
    let familyId: string;
    try {
      familyId = await s.currentFamilyId(db, context.userId);
    } catch {
      return { count: 0 };
    }
    if (!hasFeature("timesheets", { familyId }) || !(await s.householdTimesheetsOn(familyId))) return { count: 0 };
    const { data: owner } = await db.rpc("is_family_owner", { _family_id: familyId });
    if (!owner) return { count: 0 };
    const { count, error } = await (await s.adminDb())
      .from("timesheets")
      .select("id", { count: "exact", head: true })
      .eq("family_id", familyId)
      .eq("status", "submitted");
    if (error) throw new Error(error.message);
    return { count: count ?? 0 };
  });


export const listHouseholdTimesheets = createServerFn({ method: "GET" })
  .middleware([requireVerifiedAccount])
  .handler(async ({ context }): Promise<TimesheetView[]> => {
    const s = await import("@/lib/timesheets.server");
    const db = context.supabase as unknown as AnyDb;
    const familyId = await s.currentFamilyId(db, context.userId);
    await s.assertOwner(db, familyId, "read");
    const admin = await s.adminDb();
    const { timeZone } = await s.loadPaySettings(admin, familyId);
    const { periodIsCurrent } = await import("@/lib/timesheet-periods");
    const today = s.todayKey(timeZone);
    const { data, error } = await admin
      .from("timesheets")
      .select("*, family_members!inner(timesheet_start_date, name, sick_time_enabled, pto_enabled)")
      .eq("family_id", familyId)
      .order("period_start", { ascending: false })
      .limit(80);
    if (error) throw new Error(error.message);
    // Ended drafts are listed so Owners can close obsolete periods; the current draft is
    // shown read-only. Pre-start periods and drafts for periods that haven't begun stay hidden.
    const rows = (data ?? []).filter((t: any) => {
      const start = t.family_members?.timesheet_start_date as string | null;
      if (t.status !== "draft") return true;
      if (t.period_start > today) return false;
      return !start || t.period_end >= start;
    });
    // Review reads the submission snapshot; unfinished current drafts read saved entries (read-only, no sync).
    return Promise.all(rows.map(async ({ family_members: fm, ...t }: any) => {
      const current = periodIsCurrent(t, today);
      // Editable sheets always read live entries; snapshots are only for finalized history.
      const editable = t.status === "draft" || t.status === "needs_correction";
      const entries = editable
        ? ((await s.loadEntries(admin, t.id, timeZone)) as TimesheetEntry[])
        : ((t.snapshot?.entries ?? []) as TimesheetEntry[]);
      return {
        ...t,
        caregiver_name: t.snapshot?.caregiver_name ?? t.caregiver_name ?? fm?.name ?? "Caregiver",
        time_zone: editable ? timeZone : t.snapshot?.time_zone ?? "UTC",
        entries,
        is_current: current,
        leave: { sick: fm?.sick_time_enabled === true, pto: fm?.pto_enabled === true },
      };
    }));
  });

/** Owner closes an unfinished/obsolete timesheet: read-only history, never actionable. Approved stays approved. */
export const closeTimesheet = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ timesheet_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const db = context.supabase as unknown as AnyDb;
    const familyId = await s.currentFamilyId(db, context.userId);
    await s.assertOwner(db, familyId);
    const admin = await s.adminDb();
    const { data: sheet, error: se } = await admin.from("timesheets").select("*").eq("id", data.timesheet_id).eq("family_id", familyId).maybeSingle();
    if (se || !sheet) throw new Error("Timesheet not found");
    if (!["draft", "needs_correction", "submitted"].includes(sheet.status)) throw new Error("This timesheet is already finalized");
    const { error } = await admin.rpc("transition_timesheet_atomic", {
      _family: familyId, _sheet: sheet.id, _actor: context.userId, _action: "close",
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const reviewTimesheet = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) =>
    z.object({
      timesheet_id: z.string().uuid(),
      action: z.enum(["approve", "request_correction"]),
      note: z.string().max(1000).nullable(),
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const db = context.supabase as unknown as AnyDb;
    const familyId = await s.currentFamilyId(db, context.userId);
    await s.assertOwner(db, familyId);
    const admin = await s.adminDb();
    const gate = await import("./ios-push-single.server");
    if (await gate.testSheet(data.timesheet_id)) {
      const { iosPushConfig } = await import("./ios-push.server");
      const config = iosPushConfig();
      if (data.action !== "approve" || !config || config.sandbox?.family !== familyId ||
          !(await gate.permitted(config.sandbox, data.timesheet_id, "approved"))) throw new Error("QA window closed");
    }
    const { error } = await admin.rpc("transition_timesheet_atomic", {
      _family: familyId, _sheet: data.timesheet_id, _actor: context.userId,
      _action: data.action, _note: data.note,
    });
    if (error) throw new Error(error.message);
    const { notifyTimesheetReviewed } = await import("@/lib/timesheet-notify.server");
    await notifyTimesheetReviewed(data.timesheet_id);
    return { ok: true };
  });

/** Owner adjusts actual time/note on a submitted timesheet. Never touches the calendar event. */
export const ownerEditEntry = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) =>
    z.object({
      timesheet_id: z.string().uuid(),
      entry_id: z.string().uuid(),
      start: hhmm,
      end: hhmm,
      note: z.string().max(500).nullable(),
      ...paidInput,
      ...leaveInput,
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const db = context.supabase as unknown as AnyDb;
    const familyId = await s.currentFamilyId(db, context.userId);
    await s.assertOwner(db, familyId);
    const admin = await s.adminDb();
    const { data: sheet, error: se } = await admin.from("timesheets").select("*").eq("id", data.timesheet_id).eq("family_id", familyId).single();
    if (se || !sheet) throw new Error("Timesheet not found");
    // Owners may review-edit submitted sheets and correct approved ones; status and approval details stay as-is.
    if (sheet.status !== "submitted" && sheet.status !== "approved") throw new Error("Only submitted or approved timesheets can be edited");
    const { data: entry, error: ee } = await admin
      .from("timesheet_entries")
      .select("id, work_date, actual_start, actual_end, note, owner_edited_at, sick_hours, pto_hours")
      .eq("id", data.entry_id)
      .eq("timesheet_id", sheet.id)
      .single();
    if (ee || !entry) throw new Error("Entry not found");
    const tz = sheet.snapshot?.time_zone ?? (await s.loadPaySettings(admin, familyId)).timeZone;
    const start = s.zonedInstant(entry.work_date, data.start, tz);
    const end = workedEnd(start, s.zonedInstant(entry.work_date, data.end, tz), data.no_work);
    const leave = leavePatch(data);
    const patch: Record<string, unknown> = {
      actual_start: start.toISOString(),
      actual_end: end.toISOString(),
      note: data.note?.trim() || null,
      // the locked RPC rechecks the paid cap against stored leave when a value is omitted
      ...paidPatch(data, start, end, (leave.sick ?? Number(entry.sick_hours ?? 0)) + (leave.pto ?? Number(entry.pto_hours ?? 0))),
      ...(leave.sick != null ? { sick_hours: leave.sick } : {}),
      ...(leave.pto != null ? { pto_hours: leave.pto } : {}),
      owner_edited_at: new Date().toISOString(),
      owner_edited_by: context.userId,
      actual_time_confirmed: true,
    };
    const { error } = await admin.rpc("correct_timesheet_entry_atomic", {
      _family: familyId, _sheet: sheet.id, _entry: entry.id, _actor: context.userId, _patch: patch,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/* ------------------------------------------------------- email notifications */

const notifySchema = z.object({
  notify_ready: z.boolean(),
  notify_reminder: z.boolean(),
  notify_owner_submit: z.boolean(),
  notify_correction: z.boolean(),
  notify_approved: z.boolean(),
});
export type TimesheetNotifySettings = z.infer<typeof notifySchema>;

export const getNotifySettings = createServerFn({ method: "GET" })
  .middleware([requireVerifiedAccount])
  .handler(async ({ context }): Promise<TimesheetNotifySettings> => {
    const s = await import("@/lib/timesheets.server");
    const n = await import("@/lib/timesheet-notify.server");
    const db = context.supabase as unknown as AnyDb;
    const familyId = await s.currentFamilyId(db, context.userId);
    await s.assertOwner(db, familyId, "read");
    return n.loadNotifySettings(await s.adminDb(), familyId);
  });

export const saveNotifySettings = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => notifySchema.parse(d))
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const db = context.supabase as unknown as AnyDb;
    const familyId = await s.currentFamilyId(db, context.userId);
    await s.assertOwner(db, familyId);
    const admin = await s.adminDb();
    const existing = await admin.from("timesheet_settings").select("family_id").eq("family_id", familyId).maybeSingle();
    const { DEFAULT_PAY_SETTINGS } = await import("@/lib/timesheet-periods");
    const { error } = existing.data
      ? await admin.from("timesheet_settings").update(data).eq("family_id", familyId)
      : await admin.from("timesheet_settings").insert({ family_id: familyId, ...DEFAULT_PAY_SETTINGS, ...data });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Caregiver-controlled: Timesheet emails on/off for her own record. */
export const getMyTimesheetEmailPref = createServerFn({ method: "GET" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d?: { family_id?: string }) => z.object({ family_id: z.string().uuid().optional() }).parse(d ?? {}))
  .handler(async ({ data: input, context }) => {
    const s = await import("@/lib/timesheets.server");
    const me = await s.myCaregiver(context.supabase as unknown as AnyDb, context.userId, "read", input.family_id);
    const { data } = await (await s.adminDb()).from("family_members").select("timesheet_emails_enabled").eq("id", me.memberId).single();
    return { enabled: data?.timesheet_emails_enabled !== false };
  });

export const setMyTimesheetEmailPref = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ family_id: z.string().uuid().optional(), enabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const me = await s.myCaregiver(context.supabase as unknown as AnyDb, context.userId, "write", data.family_id);
    const admin = await s.adminDb();
    // Only an actual ON -> OFF transition notifies owners.
    const { data: changed, error } = await admin
      .from("family_members")
      .update({ timesheet_emails_enabled: data.enabled })
      .eq("id", me.memberId)
      .eq("timesheet_emails_enabled", !data.enabled)
      .select("updated_at");
    if (error) throw new Error(error.message);
    if (!data.enabled && changed?.length) {
      const { notifyOwnersOptOut } = await import("@/lib/timesheet-notify.server");
      await notifyOwnersOptOut(me.familyId, me.memberId, changed[0].updated_at ?? new Date().toISOString());
    }
    return { enabled: data.enabled };
  });

/* ------------------------------------------------- owner-managed time cards */

async function ownerCtx(context: { supabase: unknown; userId: string }, mode: "write" | "read" = "write") {
  const s = await import("@/lib/timesheets.server");
  const db = context.supabase as unknown as AnyDb;
  const familyId = await s.currentFamilyId(db, context.userId);
  await s.assertOwner(db, familyId, mode);
  return { s, familyId, admin: await s.adminDb() };
}

/** Owner-managed draft for a no-login caregiver; refuses anything else. */
async function managedEditableSheet(
  s: typeof import("@/lib/timesheets.server"),
  admin: AnyDb,
  familyId: string,
  timesheetId: string,
) {
  const { data, error } = await admin.from("timesheets").select("*").eq("id", timesheetId).eq("family_id", familyId).maybeSingle();
  if (error || !data) throw new Error("Timesheet not found");
  await s.ownerManagedCaregiver(admin, familyId, data.family_member_id);
  if (data.status !== "draft" && data.status !== "needs_correction") throw new Error("This time card is already finalized");
  return data as any;
}

/**
 * Timesheet-enabled, active caregivers without sign-in access, plus the
 * offsets of earlier pay periods whose time card is still unfinished.
 */
export const listOwnerManagedCaregivers = createServerFn({ method: "GET" })
  .middleware([requireVerifiedAccount])
  .handler(async ({ context }): Promise<{ member_id: string; name: string; attention_offsets: number[] }[]> => {
    const { s, familyId, admin } = await ownerCtx(context, "read");
    if (!(await s.householdTimesheetsOn(familyId))) return [];
    const { payPeriodFor } = await import("@/lib/timesheet-periods");
    const [m, fu, pay] = await Promise.all([
      admin
        .from("family_members")
        .select("id, name, sort_order, timesheet_start_date")
        .eq("family_id", familyId)
        .eq("role", "caregiver")
        .eq("active", true)
        .eq("timesheets_enabled", true)
        .is("removed_at", null)
        .order("sort_order", { ascending: true }),
      admin.from("family_users").select("family_member_id").eq("family_id", familyId).not("family_member_id", "is", null),
      s.loadPaySettings(admin, familyId),
    ]);
    if (m.error) throw new Error(m.error.message);
    if (fu.error) throw new Error(fu.error.message);
    const linked = new Set((fu.data ?? []).map((r: any) => r.family_member_id as string));
    const members = (m.data ?? []).filter((r: any) => !linked.has(r.id));
    // Existing pay-period math: offset 0 = current period in the household time zone.
    const today = s.todayKey(pay.timeZone);
    const startById = new Map<string, string | null>((m.data ?? []).map((r: any) => [r.id as string, (r.timesheet_start_date as string | null) ?? null]));
    const offsetByStart = new Map<string, number>();
    for (let o = -1; o >= -60; o--) offsetByStart.set(payPeriodFor(pay.settings, today, o).start, o);
    const unfinished = members.length
      ? await admin
          .from("timesheets")
          .select("id, family_member_id, period_start, period_end")
          .eq("family_id", familyId)
          .in("family_member_id", members.map((r: any) => r.id))
          .in("status", ["draft", "needs_correction"])
      : { data: [], error: null };
    if (unfinished.error) throw new Error(unfinished.error.message);
    // Only cards with hours count; browsing back creates empty drafts.
    const ids = (unfinished.data ?? []).map((t: any) => t.id as string);
    const withEntries = ids.length
      ? await admin.from("timesheet_entries").select("timesheet_id").in("timesheet_id", ids)
      : { data: [], error: null };
    if (withEntries.error) throw new Error(withEntries.error.message);
    const hasHours = new Set((withEntries.data ?? []).map((e: any) => e.timesheet_id as string));
    const attention = new Map<string, number[]>();
    for (const t of unfinished.data ?? []) {
      const o = offsetByStart.get(t.period_start);
      const st = startById.get(t.family_member_id);
      if (o === undefined || !hasHours.has(t.id) || (st && t.period_end < st)) continue;
      attention.set(t.family_member_id, [...(attention.get(t.family_member_id) ?? []), o]);
    }
    return members.map((r: any) => ({
      member_id: r.id,
      name: r.name,
      attention_offsets: (attention.get(r.id) ?? []).sort((a, b) => b - a),
    }));
  });

export const getOwnerManagedTimesheet = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ member_id: z.string().uuid(), offset: z.number().int().min(-60).max(0) }).parse(d))
  .handler(async ({ data, context }): Promise<TimesheetView & { offset: number }> => {
    const { s, familyId, admin } = await ownerCtx(context);
    const member = await s.ownerManagedCaregiver(admin, familyId, data.member_id);
    if (!member.active || member.removed_at) throw new Error("Caregiver not found");
    const { sheet, timeZone, startDate } = await s.ensureTimesheet(admin, familyId, data.member_id, data.offset);
    const fresh = (await admin.from("timesheets").select("*").eq("id", sheet.id).single()).data;
    const finalized = fresh.status === "approved" || fresh.status === "submitted" || fresh.status === "closed";
    return {
      ...fresh,
      leave: member.leave,
      offset: data.offset,
      before_start: !!startDate && fresh.period_end < startDate,
      time_zone: finalized ? fresh.snapshot?.time_zone ?? timeZone : timeZone,
      entries: finalized && fresh.snapshot?.entries ? fresh.snapshot.entries : await s.loadEntries(admin, sheet.id, timeZone),
    };
  });

export const ownerSaveManagedEntry = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) =>
    z.object({
      timesheet_id: z.string().uuid(),
      entry_id: z.string().uuid().nullable(),
      work_date: dateKey,
      start: hhmm,
      end: hhmm,
      note: z.string().max(500).nullable(),
      ...paidInput,
      ...leaveInput,
    }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const { s, familyId, admin } = await ownerCtx(context);
    const sheet = await managedEditableSheet(s, admin, familyId, data.timesheet_id);
    if (data.work_date < sheet.period_start || data.work_date > sheet.period_end) throw new Error("Pick a date inside this pay period");
    const { timeZone } = await s.loadPaySettings(admin, familyId);
    const start = s.zonedInstant(data.work_date, data.start, timeZone);
    const end = workedEnd(start, s.zonedInstant(data.work_date, data.end, timeZone), data.no_work);
    const note = data.note?.trim() || null;
    const leave = leavePatch(data);
    const paid = paidPatch(data, start, end, (leave.sick ?? 0) + (leave.pto ?? 0));
    // Locked RPC: household advisory lock + parent row lock before any entry write.
    const { error } = await admin.rpc("owner_save_managed_entry_atomic", {
      _family: familyId, _sheet: sheet.id, _entry: data.entry_id, _actor: context.userId,
      _work_date: data.work_date, _start: start.toISOString(), _end: end.toISOString(),
      _note: note, _paid_hours: paid.paid_hours, _paid_note: paid.paid_note,
      _sick_hours: leave.sick, _pto_hours: leave.pto,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const ownerDeleteManagedEntry = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ timesheet_id: z.string().uuid(), entry_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { s, familyId, admin } = await ownerCtx(context);
    const sheet = await managedEditableSheet(s, admin, familyId, data.timesheet_id);
    const { error } = await admin.rpc("owner_delete_managed_entry_atomic", {
      _family: familyId, _sheet: sheet.id, _entry: data.entry_id, _actor: context.userId,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Owner explicitly resolves a moved-shift conflict on an owner-managed time card. */
export const ownerResolveManagedConflict = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ timesheet_id: z.string().uuid(), entry_id: z.string().uuid(), action: z.enum(["keep", "discard"]) }).parse(d))
  .handler(async ({ data, context }) => {
    const { s, familyId, admin } = await ownerCtx(context);
    const sheet = await managedEditableSheet(s, admin, familyId, data.timesheet_id);
    const { error } = await admin.rpc("resolve_timesheet_conflict_atomic", {
      _family: familyId, _sheet: sheet.id, _entry: data.entry_id, _actor: context.userId, _member: null, _action: data.action,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Owner decision on a shift flagged as already finalized elsewhere (any caregiver sheet in the household). */
export const ownerResolveDuplicateConflict = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ timesheet_id: z.string().uuid(), entry_id: z.string().uuid(), action: z.enum(["keep", "discard"]) }).parse(d))
  .handler(async ({ data, context }) => {
    const { familyId, admin } = await ownerCtx(context);
    const { error } = await admin.rpc("resolve_timesheet_conflict_atomic", {
      _family: familyId, _sheet: data.timesheet_id, _entry: data.entry_id, _actor: context.userId, _member: null, _action: data.action,
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/** Owner finalizes (approves) an owner-managed time card. No caregiver submission, no emails. */
export const ownerFinalizeManaged = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ timesheet_id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const { s, familyId, admin } = await ownerCtx(context);
    const sheet = await managedEditableSheet(s, admin, familyId, data.timesheet_id);
    await s.reconcileShiftTimesheets(admin, familyId, [sheet.family_member_id as string]);
    const { error } = await admin.rpc("transition_timesheet_atomic", {
      _family: familyId, _sheet: sheet.id, _actor: context.userId, _action: "finalize_managed",
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/* ------------------------------------------------------- household switch */

/** Household Timesheets switch + whether the caller has any time cards to look back on. */
export const getTimesheetsStatus = createServerFn({ method: "GET" })
  .middleware([requireVerifiedAccount])
  .handler(async ({ context }): Promise<{ enabled: boolean; has_history: boolean }> => {
    const s = await import("@/lib/timesheets.server");
    const db = context.supabase as unknown as AnyDb;
    let familyId: string;
    try {
      familyId = await s.currentFamilyId(db, context.userId);
    } catch {
      return { enabled: false, has_history: false };
    }
    const enabled = await s.householdTimesheetsOn(familyId);
    const admin = await s.adminDb();
    const { data: owner } = await db.rpc("is_family_owner", { _family_id: familyId });
    let q = admin.from("timesheets").select("id", { count: "exact", head: true }).eq("family_id", familyId);
    if (!owner) {
      const { data: mine } = await db.rpc("my_caregiver_member_id", { _family_id: familyId });
      if (!mine) return { enabled, has_history: false };
      q = q.eq("family_member_id", mine);
    }
    const { count } = await q;
    return { enabled, has_history: (count ?? 0) > 0 };
  });

/** Owner-only. Never touches existing time cards, hours, statuses or caregiver preferences. */
export const setTimesheetsEnabled = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => z.object({ enabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    const s = await import("@/lib/timesheets.server");
    const db = context.supabase as unknown as AnyDb;
    const familyId = await s.currentFamilyId(db, context.userId);
    await s.assertOwner(db, familyId, "read");
    const { error } = await (await s.adminDb()).from("families").update({ timesheets_enabled: data.enabled }).eq("id", familyId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });
