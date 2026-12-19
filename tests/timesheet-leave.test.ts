import { readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { leaveEmailTotals } from "@/lib/timesheet-notify.server";
import { timesheetDocTotals, timesheetSummary, type TimesheetDoc } from "@/lib/caregiver-timesheet-pdf";
import { caregiverLeavePatch, caregiverPaymentPatch } from "@/lib/caregiver-payment";

// Sick Time / PTO: stored apart from worked hours, per-caregiver on/off, payable = worked + leave.
const dir = new URL("../drizzle/migrations/", import.meta.url);
const find = (suffix: string) => readdirSync(dir).filter(f => f.endsWith(suffix)).sort().pop();
const sql = ["reassociate_timesheet_entries_by_lineage.sql", "preserve_timesheet_exclusions_and_restore_auto_flags.sql", "protect_paid_conflict_resolution.sql", "timesheet_sick_time_and_pto.sql", "protect_paid_manual_entry_deletion.sql", "owner_only_timesheet_payments.sql"]
  .map(f => readFileSync(new URL(find(f) ?? "missing.sql", dir), "utf8")).join("\n");
const schemaSql = readFileSync(new URL("./fixtures/timesheet-refresh-schema.sql", import.meta.url), "utf8");

const TZ = "America/Los_Angeles";
const SETTINGS = { frequency: "biweekly", anchor_date: "2026-10-03", semimonthly_first_end: 15 };
const START = "2026-12-12", END = "2026-12-25", DAY = "2026-12-16";
const S = "2026-12-16T15:00:00Z", E = "2026-12-17T00:30:00Z"; // 9.5 worked hours
let db: PGlite;
let today: string;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(schemaSql);
  await db.exec(sql);
  today = (await db.query<{ d: string }>(`select (clock_timestamp() at time zone '${TZ}')::date::text as d`)).rows[0]!.d;
}, 120_000);

async function household(leave: { sick?: boolean; pto?: boolean } = {}, signIn = true) {
  const family = randomUUID(), member = randomUUID(), master = randomUUID(), caregiver = randomUUID(), owner = randomUUID();
  await db.query("insert into families(id,timezone) values ($1,$2)", [family, TZ]);
  await db.query("insert into timesheet_settings values ($1,$2,$3,$4)", [family, SETTINGS.frequency, SETTINGS.anchor_date, SETTINGS.semimonthly_first_end]);
  await db.query("insert into family_members(id,family_id,name,sick_time_enabled,pto_enabled) values ($1,$2,'Michelle',$3,$4)", [member, family, leave.sick === true, leave.pto === true]);
  if (signIn) await db.query("insert into family_users(family_id,user_id,role,family_member_id) values ($1,$2,'viewer',$3)", [family, caregiver, member]);
  await db.query("insert into family_users(family_id,user_id,role) values ($1,$2,'owner')", [family, owner]);
  await db.query("insert into events(id,start_at,recurrence_rule,excluded_dates) values ($1,'2026-10-05T14:30:00Z','FREQ=WEEKLY;BYDAY=MO,WE,TH',$2)", [master, [DAY]]);
  const sheet = (await db.query<{ id: string }>("insert into timesheets(family_id,family_member_id,caregiver_name,period_start,period_end) values ($1,$2,'Michelle',$3,$4) returning id", [family, member, START, END])).rows[0]!.id;
  const entry = (await db.query<{ id: string }>(
    `insert into timesheet_entries(timesheet_id,family_id,event_id,occurrence_key,work_date,scheduled_title,scheduled_start,scheduled_end,actual_start,actual_end)
     values ($1,$2,$3,$4,$5,'Michelle','2026-12-16T15:30:00Z','2026-12-17T01:30:00Z','2026-12-16T15:30:00Z','2026-12-17T01:30:00Z') returning id`,
    [sheet, family, master, `${master}:${DAY}`, DAY])).rows[0]!.id;
  return { family, member, master, sheet, entry, caregiver, owner };
}
type H = Awaited<ReturnType<typeof household>>;
type Opt = { entry?: string | null; start?: string; end?: string; paid?: number | null; paidNote?: string | null; sick?: number | null; pto?: number | null };
const save = (h: H, o: Opt = {}) => db.query(
  "select public.save_timesheet_entry_atomic($1,$2,$3,$4,$5,$6::date,$7::timestamptz,$8::timestamptz,$9,$10,$11,$12,$13)",
  [h.family, h.sheet, o.entry === undefined ? h.entry : o.entry, h.caregiver, h.member, DAY, o.start ?? S, o.end ?? E, null, o.paid ?? null, o.paidNote ?? null, o.sick ?? null, o.pto ?? null]);
const ownerSave = (h: H, o: Opt = {}) => db.query(
  "select public.owner_save_managed_entry_atomic($1,$2,$3,$4,$5::date,$6::timestamptz,$7::timestamptz,$8,$9,$10,$11,$12)",
  [h.family, h.sheet, o.entry === undefined ? h.entry : o.entry, h.owner, DAY, o.start ?? S, o.end ?? E, null, o.paid ?? null, o.paidNote ?? null, o.sick ?? null, o.pto ?? null]);
const correct = (h: H, patch: Record<string, unknown>) =>
  db.query("select public.correct_timesheet_entry_atomic($1,$2,$3,$4,$5::jsonb)", [h.family, h.sheet, h.entry, h.owner, JSON.stringify({ actual_start: S, actual_end: E, note: null, ...patch })]);
const row = async (id: string) => (await db.query<{ sick: number; pto: number; worked: number; paid: number | null; confirmed: boolean; event_id: string | null }>(
  `select sick_hours::float8 as sick, pto_hours::float8 as pto, (extract(epoch from (actual_end-actual_start))/3600)::float8 as worked,
     paid_hours::float8 as paid, actual_time_confirmed as confirmed, event_id from timesheet_entries where id=$1`, [id])).rows[0]!;

describe("Sick Time and PTO on timesheet entries", () => {
  it("defaults to zero leave and both caregiver switches off", async () => {
    const h = await household();
    expect(await row(h.entry)).toMatchObject({ sick: 0, pto: 0 });
    const m = (await db.query<{ s: boolean; p: boolean }>("select sick_time_enabled s, pto_enabled p from family_members where id=$1", [h.member])).rows[0]!;
    expect(m).toEqual({ s: false, p: false });
  });

  it("stores partial-day leave apart from worked hours", async () => {
    const h = await household({ sick: true, pto: true });
    await save(h, { sick: 3, pto: 1.5 });
    expect(await row(h.entry)).toMatchObject({ sick: 3, pto: 1.5, worked: 9.5, confirmed: true });
  });

  it("records a full-day leave with zero worked hours, and requires leave for it", async () => {
    const h = await household({ sick: true });
    await save(h, { end: S, sick: 8 });
    expect(await row(h.entry)).toMatchObject({ sick: 8, worked: 0 });
    await expect(save(h, { end: S, sick: 0 })).rejects.toThrow("Enter worked time, Sick Time or PTO");
    // a new leave-only day with no scheduled shift
    await save(h, { entry: null, end: S, sick: 4 });
    expect((await db.query("select 1 from timesheet_entries where timesheet_id=$1 and is_manual and sick_hours=4", [h.sheet])).rows).toHaveLength(1);
  });

  it("refuses a leave type the Owner has not turned on, for caregiver and owner saves", async () => {
    const h = await household({ sick: true });
    await expect(save(h, { pto: 2 })).rejects.toThrow("PTO is not turned on for this caregiver");
    const none = await household({}, false);
    await expect(ownerSave(none, { sick: 2 })).rejects.toThrow("Sick Time is not turned on for this caregiver");
    await expect(save(h, { sick: 25 })).rejects.toThrow("between 0 and 24");
    expect(await row(h.entry)).toMatchObject({ sick: 0, pto: 0 });
  });

  it("keeps recorded hours after a type is turned off: they may stay or shrink, never grow", async () => {
    const h = await household({ pto: true });
    await save(h, { pto: 4 });
    await db.query("update family_members set pto_enabled=false where id=$1", [h.member]);
    await save(h, { pto: 4 });
    await save(h, { pto: 2 });
    await expect(save(h, { pto: 3 })).rejects.toThrow("PTO is not turned on");
    expect(await row(h.entry)).toMatchObject({ pto: 2 });
  });

  it("leaves stored leave untouched when a caller omits it", async () => {
    const h = await household({ sick: true });
    await save(h, { sick: 3 });
    await save(h, {});
    expect(await row(h.entry)).toMatchObject({ sick: 3 });
  });

  it("caps owner-recorded payments at payable hours and keeps fully paid caregiver locks", async () => {
    const managed = await household({ sick: true }, false);
    await expect(ownerSave(managed, { paid: 10 })).rejects.toThrow("Paid hours can't exceed hours worked");
    await expect(ownerSave(managed, { sick: 2, paid: 12 })).rejects.toThrow("Paid hours can't exceed payable hours");
    await ownerSave(managed, { sick: 2, paid: 11.5 });
    expect(await row(managed.entry)).toMatchObject({ sick: 2, paid: 11.5 });
    const h = await household({ sick: true });
    await save(h, { sick: 2 });
    await db.query("update timesheet_entries set paid_hours=11.5 where id=$1", [h.entry]);
    await expect(save(h, { sick: 3 })).rejects.toThrow("Fully paid entries can't be changed by caregivers");
    await expect(db.query("delete from timesheet_entries where id=$1", [h.entry])).rejects.toThrow("Fully paid entries can't be changed by caregivers");
    expect(await row(h.entry)).toMatchObject({ sick: 2, paid: 11.5 });
  });

  it("protects a fully paid full-day leave", async () => {
    const h = await household({ pto: true });
    await save(h, { end: S, pto: 8 });
    await db.query("update timesheet_entries set paid_hours=8 where id=$1", [h.entry]);
    await expect(save(h, { end: S, pto: 9 })).rejects.toThrow("Fully paid entries can't be changed by caregivers");
  });

  it("rejects caregiver payment amounts and notes on existing and new shifts", async () => {
    const h = await household({ sick: true });
    for (const entry of [h.entry, null]) {
      await expect(save(h, { entry, paid: 1 })).rejects.toThrow("Only household owners can change payments");
      await expect(save(h, { entry, paid: 0 })).rejects.toThrow("Only household owners can change payments");
      await expect(save(h, { entry, paidNote: "cash" })).rejects.toThrow("Only household owners can change payments");
    }
    expect(await row(h.entry)).toMatchObject({ paid: null, sick: 0 });
    expect((await db.query("select id from timesheet_entries where timesheet_id=$1", [h.sheet])).rows).toHaveLength(1);
  });

  it("preserves partial payments and notes during caregiver work and leave edits", async () => {
    const h = await household({ sick: true, pto: true });
    await db.query("update timesheet_entries set paid_hours=4, paid_note='Owner payment' where id=$1", [h.entry]);
    await save(h, { sick: 2, pto: 1 });
    expect(await row(h.entry)).toMatchObject({ paid: 4, worked: 9.5, sick: 2, pto: 1 });
    expect((await db.query<{ note: string }>("select paid_note as note from timesheet_entries where id=$1", [h.entry])).rows[0]!.note).toBe("Owner payment");
    await expect(save(h, { end: S, sick: 1 })).rejects.toThrow("Paid hours can't exceed payable hours");
    expect(await row(h.entry)).toMatchObject({ paid: 4, sick: 2, pto: 1 });
  });

  it("preserves payment-note-only entries when caregiver payment args are null", async () => {
    const h = await household();
    await db.query("update timesheet_entries set paid_note='Owner reference' where id=$1", [h.entry]);
    await save(h);
    expect((await db.query<{ note: string }>("select paid_note as note from timesheet_entries where id=$1", [h.entry])).rows[0]!.note).toBe("Owner reference");
  });

  it("refuses caregiver deletion with any Sick Time payment but still deletes unpaid leave", async () => {
    const h = await household({ sick: true });
    const remove = (id: string) => db.query("select public.delete_timesheet_entry_atomic($1,$2,$3,$4,$5)", [h.family, h.sheet, id, h.caregiver, h.member]);
    const manualId = async (payment: string) => (await db.query<{ id: string }>(
      `select id from timesheet_entries where timesheet_id=$1 and is_manual and ${payment}`, [h.sheet])).rows[0]!.id;

    await save(h, { entry: null, end: S, sick: 8 });
    await db.query("update timesheet_entries set paid_hours=4 where timesheet_id=$1 and is_manual", [h.sheet]);
    const partial = await manualId("paid_hours=4");
    await expect(remove(partial)).rejects.toThrow("Paid shifts can't be removed. Clear the payment first.");
    expect(await row(partial)).toMatchObject({ sick: 8, worked: 0, paid: 4 });

    await save(h, { entry: null, end: S, sick: 8 });
    await db.query("update timesheet_entries set paid_note='Paid in cash' where timesheet_id=$1 and is_manual and paid_hours is null", [h.sheet]);
    await expect(remove(await manualId("paid_note is not null"))).rejects.toThrow("Paid shifts can't be removed");

    await save(h, { entry: null, end: S, sick: 8 });
    const unpaid = await manualId("paid_hours is null and paid_note is null");
    await remove(unpaid);
    expect((await db.query("select 1 from timesheet_entries where id=$1", [unpaid])).rows).toHaveLength(0);
  });

  it("refuses owner deletion with any PTO payment but still deletes unpaid leave", async () => {
    const h = await household({ pto: true }, false);
    const remove = (id: string) => db.query("select public.owner_delete_managed_entry_atomic($1,$2,$3,$4)", [h.family, h.sheet, id, h.owner]);
    const manualId = async (payment: string) => (await db.query<{ id: string }>(
      `select id from timesheet_entries where timesheet_id=$1 and is_manual and ${payment}`, [h.sheet])).rows[0]!.id;

    await ownerSave(h, { entry: null, end: S, pto: 8, paid: 4 });
    const partial = await manualId("paid_hours=4");
    await expect(remove(partial)).rejects.toThrow("Paid shifts can't be removed. Clear the payment first.");
    expect(await row(partial)).toMatchObject({ pto: 8, worked: 0, paid: 4 });

    await ownerSave(h, { entry: null, end: S, pto: 8, paidNote: "Paid in cash" });
    await expect(remove(await manualId("paid_note is not null"))).rejects.toThrow("Paid shifts can't be removed");

    await ownerSave(h, { entry: null, end: S, pto: 8 });
    const unpaid = await manualId("paid_hours is null and paid_note is null");
    await remove(unpaid);
    expect((await db.query("select 1 from timesheet_entries where id=$1", [unpaid])).rows).toHaveLength(0);
  });

  it("keeps leave across a schedule refresh and a same-date replacement event", async () => {
    const h = await household({ sick: true });
    await save(h, { sick: 3 });
    const next = randomUUID();
    await db.query("insert into events(id,start_at,split_from_event_id,split_from_date) values ($1,'2026-12-16T15:15:00Z',$2,$3)", [next, h.master, DAY]);
    await db.query("select public.refresh_timesheet_atomic($1,$2,$3::jsonb,$4,$5::date,$6::date,$7::date,$8::jsonb)",
      [h.family, h.member, JSON.stringify(SETTINGS), TZ, today, START, END,
        JSON.stringify([{ event_id: next, occurrence_key: `${next}:${DAY}`, work_date: DAY, title: "Michelle", start: "2026-12-16T15:15:00Z", end: "2026-12-17T01:15:00Z" }])]);
    const rows = (await db.query<{ id: string }>("select id from timesheet_entries where timesheet_id=$1", [h.sheet])).rows;
    expect(rows).toHaveLength(1);
    expect(await row(rows[0]!.id)).toMatchObject({ sick: 3, worked: 9.5, event_id: next });
  });

  it("lets an Owner record leave on a managed time card and correct a submitted sheet", async () => {
    const managed = await household({ sick: true, pto: true }, false);
    await ownerSave(managed, { sick: 2, pto: 1 });
    expect(await row(managed.entry)).toMatchObject({ sick: 2, pto: 1, worked: 9.5 });

    const h = await household({ sick: true });
    await db.query("update timesheets set status='submitted', submitted_at=now(), snapshot='{\"entries\":[]}'::jsonb where id=$1", [h.sheet]);
    await correct(h, { sick_hours: 4 });
    expect(await row(h.entry)).toMatchObject({ sick: 4, worked: 9.5 });
    const snap = (await db.query<{ e: { sick_hours: number }[] }>("select snapshot->'entries' as e from timesheets where id=$1", [h.sheet])).rows[0]!.e;
    expect(snap[0]!.sick_hours).toBe(4);
    await expect(correct(h, { pto_hours: 1 })).rejects.toThrow("PTO is not turned on");
    // full-day leave correction, and stored leave survives a correction that omits it
    await correct(h, { actual_end: S });
    expect(await row(h.entry)).toMatchObject({ sick: 4, worked: 0 });
  });

  it("leaves finalized sheets and other caregivers' sheets untouched", async () => {
    const h = await household({ sick: true });
    await db.query("update timesheets set status='approved' where id=$1", [h.sheet]);
    await expect(save(h, { sick: 2 })).rejects.toThrow("submitted and can't be edited");
    const other = await household({ sick: true });
    await expect(db.query(
      "select public.save_timesheet_entry_atomic($1,$2,$3,$4,$5,$6::date,$7::timestamptz,$8::timestamptz,null,null,null,2,null)",
      [h.family, h.sheet, h.entry, other.caregiver, h.member, DAY, S, E])).rejects.toThrow("Timesheet not found");
    expect(await row(h.entry)).toMatchObject({ sick: 0 });
  });
});

describe("leave totals in emails, PDFs and settings", () => {
  const e = (sick: number, pto: number, extra: Record<string, unknown> = {}) => ({ actual_start: S, actual_end: E, sick_hours: sick, pto_hours: pto, ...extra });

  it("adds email lines only when counted shifts carry leave", () => {
    expect(leaveEmailTotals([e(0, 0)])).toEqual({});
    expect(leaveEmailTotals([e(3, 0), e(0, 2), e(8, 8, { schedule_conflict_reason: "excluded" })]))
      .toEqual({ sickHours: "3.00 h", ptoHours: "2.00 h", payableHours: "24.00 h" });
  });

  it("adds PDF totals only when leave exists", () => {
    const base = { workDate: DAY, removed: false, scheduledStart: S, scheduledEnd: E, scheduledHours: 9.5, actualStart: S, actualEnd: E, actualHours: 9.5, confirmed: true, note: null };
    const doc = (rows: TimesheetDoc["rows"]): TimesheetDoc => ({ caregiverName: "Michelle", familyName: "Parker", from: new Date("2026-12-12T08:00:00Z"), to: new Date("2026-12-26T08:00:00Z"), timezone: TZ, rows });
    expect(timesheetDocTotals(doc([base]))).toMatchObject({ worked: 9.5, payable: 9.5, hasLeave: false });
    expect(timesheetSummary(doc([base]))).toContain("Total hours: 9.5");
    const withLeave = doc([{ ...base, sickHours: 3 }, { ...base, actualEnd: S, actualHours: 0, ptoHours: 8 }]);
    expect(timesheetDocTotals(withLeave)).toEqual({ worked: 9.5, sick: 3, pto: 8, payable: 20.5, hasLeave: true });
    const text = timesheetSummary(withLeave);
    expect(text).toContain("Worked hours: 9.5");
    expect(text).toContain("Sick Time hours: 3");
    expect(text).toContain("PTO hours: 8");
    expect(text).toContain("Total payable hours: 20.5");
  });

  it("saves the per-caregiver leave switches only when given", () => {
    expect(caregiverPaymentPatch({ id: "m", sick_time_enabled: true, pto_enabled: false })).toEqual({ sick_time_enabled: true, pto_enabled: false });
    expect(caregiverPaymentPatch({ id: "m", caregiver_payment_type: "paid" })).toEqual({ caregiver_payment_type: "paid" });
  });

  it("blocks leave changes while settings load and preserves the unchanged switch", () => {
    const settings = { sick_time_enabled: true, pto_enabled: true, sickTimeChanged: false, ptoChanged: false };
    expect(caregiverLeavePatch(settings, false)).toEqual({});
    expect(() => caregiverLeavePatch({ ...settings, sickTimeChanged: true }, false)).toThrow("Leave settings are still loading");
    expect(caregiverLeavePatch({ ...settings, sick_time_enabled: false, sickTimeChanged: true }, true)).toEqual({ sick_time_enabled: false });
    expect(caregiverLeavePatch({ ...settings, pto_enabled: false, ptoChanged: true }, true)).toEqual({ pto_enabled: false });
  });
});

describe("un-ticking a saved full-day leave", () => {
  it("requires real worked times instead of saving a 24-hour shift", async () => {
    const { leaveTimesMissing } = await import("@/components/TimesheetLeaveFields");
    expect(leaveTimesMissing(true, true, "07:00", "07:00")).toBe(false);
    expect(leaveTimesMissing(true, false, "07:00", "07:00")).toBe(true);
    expect(leaveTimesMissing(true, false, "07:00", "15:00")).toBe(false);
    expect(leaveTimesMissing(true, false, "22:00", "06:00")).toBe(false);
    expect(leaveTimesMissing(false, false, "07:00", "07:00")).toBe(false);
  });
});
