import { readdirSync, readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";
import { hoursBetween } from "@/lib/timesheet-periods";
import { countedNotificationEntries } from "@/lib/timesheet-notify.server";

// Runs the shipped refresh_timesheet_atomic migration against an in-memory
// Postgres. The scenario mirrors the production defect: a recurring shift
// occurrence with confirmed hours was replaced, on the same date, by a split
// one-off event, leaving the confirmed entry flagged "moved" (not counted)
// beside a new unconfirmed entry (counted).
const dir = new URL("../drizzle/migrations/", import.meta.url);
const migration = readdirSync(dir).filter(f => f.endsWith("reassociate_timesheet_entries_by_lineage.sql")).sort().pop();
const refreshSql = readFileSync(new URL(migration ?? "missing.sql", dir), "utf8");
const schemaSql = readFileSync(new URL("./fixtures/timesheet-refresh-schema.sql", import.meta.url), "utf8");

const TZ = "America/Los_Angeles";
const SETTINGS = { frequency: "biweekly", anchor_date: "2026-10-03", semimonthly_first_end: 15 };
const START = "2026-12-12", END = "2026-12-25", DAY = "2026-12-16";
let db: PGlite;
let today: string;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(schemaSql);
  await db.exec(refreshSql);
  today = (await db.query<{ d: string }>(`select (clock_timestamp() at time zone '${TZ}')::date::text as d`)).rows[0]!.d;
});

type Shift = { event_id: string; occurrence_key: string; work_date: string; title: string; start: string; end: string };
const shift = (eventId: string, workDate: string, start: string, end: string): Shift =>
  ({ event_id: eventId, occurrence_key: `${eventId}:${workDate}`, work_date: workDate, title: "Michelle", start, end });

async function household(status = "draft") {
  const family = randomUUID(), member = randomUUID(), master = randomUUID();
  await db.query("insert into families(id,timezone) values ($1,$2)", [family, TZ]);
  await db.query("insert into timesheet_settings values ($1,$2,$3,$4)", [family, SETTINGS.frequency, SETTINGS.anchor_date, SETTINGS.semimonthly_first_end]);
  await db.query("insert into family_members(id,family_id,name) values ($1,$2,'Michelle')", [member, family]);
  await db.query("insert into events(id,start_at,recurrence_rule,excluded_dates) values ($1,'2026-10-05T14:30:00Z','FREQ=WEEKLY;BYDAY=MO,WE,TH',$2)", [master, [DAY]]);
  const sheet = (await db.query<{ id: string }>("insert into timesheets(family_id,family_member_id,caregiver_name,period_start,period_end) values ($1,$2,'Michelle',$3,$4) returning id", [family, member, START, END])).rows[0]!.id;
  // The confirmed entry for the original recurring occurrence: scheduled 7:30a–5:30p, worked 7:00a–4:30p.
  const original = (await db.query<{ id: string }>(
    `insert into timesheet_entries(timesheet_id,family_id,event_id,occurrence_key,work_date,scheduled_title,scheduled_start,scheduled_end,actual_start,actual_end,actual_time_confirmed)
     values ($1,$2,$3,$4,$5,'Michelle','2026-12-16T15:30:00Z','2026-12-17T01:30:00Z','2026-12-16T15:00:00Z','2026-12-17T00:30:00Z',true) returning id`,
    [sheet, family, master, `${master}:${DAY}`, DAY])).rows[0]!.id;
  if (status !== "draft") await db.query("update timesheets set status=$2 where id=$1", [sheet, status]);
  return { family, member, master, sheet, original };
}

/** A one-off event split from `master` for its Dec 16 occurrence, starting on `localDay`. */
async function replacement(master: string, startIso: string) {
  const id = randomUUID();
  await db.query("insert into events(id,start_at,split_from_event_id,split_from_date) values ($1,$2,$3,$4)", [id, startIso, master, DAY]);
  return id;
}

const refresh = (h: { family: string; member: string }, shifts: Shift[]) =>
  db.query("select public.refresh_timesheet_atomic($1,$2,$3::jsonb,$4,$5::date,$6::date,$7::date,$8::jsonb) as sheet",
    [h.family, h.member, JSON.stringify(SETTINGS), TZ, today, START, END, JSON.stringify(shifts)]);

type Row = { id: string; event_id: string | null; occurrence_key: string | null; work_date: string; actual_start: string; actual_end: string; scheduled_start: string; scheduled_end: string;
  actual_time_confirmed: boolean; note: string | null; paid_hours: string | null; paid_note: string | null; schedule_conflict_at: string | null; schedule_conflict_reason: string | null };
const entries = async (sheet: string) => (await db.query<Row>(
  `select id,event_id,occurrence_key,work_date::text,
     to_char(actual_start at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') as actual_start, to_char(actual_end at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') as actual_end,
     to_char(scheduled_start at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') as scheduled_start, to_char(scheduled_end at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"') as scheduled_end,
     actual_time_confirmed,note,paid_hours::text,paid_note,schedule_conflict_at::text,schedule_conflict_reason
   from timesheet_entries where timesheet_id=$1 order by work_date, scheduled_start, id`, [sheet])).rows;
const countedHours = (rows: Row[]) => countedNotificationEntries(rows).reduce((n, e) => n + hoursBetween(e.actual_start, e.actual_end), 0);

describe("refresh_timesheet_atomic lineage reassociation", () => {
  it("ships the reassociation migration", () => { expect(migration).toBeTruthy(); });

  it("moves a confirmed entry to its same-date replacement event instead of duplicating it", async () => {
    const h = await household();
    const next = await replacement(h.master, "2026-12-16T15:15:00Z");
    await refresh(h, [shift(next, DAY, "2026-12-16T15:15:00Z", "2026-12-17T01:15:00Z")]);
    const rows = await entries(h.sheet);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      id: h.original, event_id: next, occurrence_key: `${next}:${DAY}`, actual_time_confirmed: true,
      actual_start: "2026-12-16T15:00:00Z", actual_end: "2026-12-17T00:30:00Z",
      scheduled_start: "2026-12-16T15:15:00Z", scheduled_end: "2026-12-17T01:15:00Z",
      schedule_conflict_at: null, schedule_conflict_reason: null,
    });
    expect(countedHours(rows)).toBe(9.5);
    expect((await db.query<{ status: string }>("select status from timesheets where id=$1", [h.sheet])).rows[0]!.status).toBe("draft");
  });

  it("repairs an already-duplicated day on the next refresh when the replacement row is untouched", async () => {
    const h = await household("needs_correction");
    const next = await replacement(h.master, "2026-12-16T15:15:00Z");
    await db.query("update timesheet_entries set schedule_conflict_at=now(), schedule_conflict_reason='moved' where id=$1", [h.original]);
    await db.query(
      `insert into timesheet_entries(timesheet_id,family_id,event_id,occurrence_key,work_date,scheduled_title,scheduled_start,scheduled_end,actual_start,actual_end)
       values ($1,$2,$3,$4,$5,'Michelle','2026-12-16T15:15:00Z','2026-12-17T01:15:00Z','2026-12-16T15:15:00Z','2026-12-17T01:15:00Z')`,
      [h.sheet, h.family, next, `${next}:${DAY}`, DAY]);
    const before = await entries(h.sheet);
    expect(before).toHaveLength(2);
    expect(countedHours(before)).toBe(10); // the defect: unconfirmed scheduled hours counted, confirmed 9.5 h ignored
    await refresh(h, [shift(next, DAY, "2026-12-16T15:15:00Z", "2026-12-17T01:15:00Z")]);
    const rows = await entries(h.sheet);
    expect(rows.map(r => r.id)).toEqual([h.original]);
    expect(rows[0]).toMatchObject({ event_id: next, actual_time_confirmed: true, schedule_conflict_at: null, schedule_conflict_reason: null });
    expect(countedHours(rows)).toBe(9.5);
  });

  it("preserves notes and payment, including on a fully paid entry", async () => {
    const h = await household();
    await db.query("update timesheet_entries set note='Stayed late Tuesday', paid_hours=9.5, paid_note='Venmo' where id=$1", [h.original]);
    const next = await replacement(h.master, "2026-12-16T15:15:00Z");
    await refresh(h, [shift(next, DAY, "2026-12-16T15:15:00Z", "2026-12-17T01:15:00Z")]);
    const rows = await entries(h.sheet);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: h.original, event_id: next, note: "Stayed late Tuesday", paid_note: "Venmo", actual_start: "2026-12-16T15:00:00Z", actual_end: "2026-12-17T00:30:00Z" });
    expect(Number(rows[0]!.paid_hours)).toBe(9.5);
  });

  it("keeps both entries when the replacement row already holds confirmed hours", async () => {
    const h = await household();
    const next = await replacement(h.master, "2026-12-16T15:15:00Z");
    await db.query(
      `insert into timesheet_entries(timesheet_id,family_id,event_id,occurrence_key,work_date,scheduled_start,scheduled_end,actual_start,actual_end,actual_time_confirmed)
       values ($1,$2,$3,$4,$5,'2026-12-16T15:15:00Z','2026-12-17T01:15:00Z','2026-12-16T16:00:00Z','2026-12-17T01:00:00Z',true)`,
      [h.sheet, h.family, next, `${next}:${DAY}`, DAY]);
    await refresh(h, [shift(next, DAY, "2026-12-16T15:15:00Z", "2026-12-17T01:15:00Z")]);
    const rows = await entries(h.sheet);
    expect(rows).toHaveLength(2);
    expect(rows.find(r => r.id === h.original)).toMatchObject({ event_id: h.master, schedule_conflict_reason: "moved" });
  });

  it("does not follow a shift moved to a different date", async () => {
    const h = await household();
    const next = await replacement(h.master, "2026-12-17T16:00:00Z");
    await refresh(h, [shift(next, "2026-12-17", "2026-12-17T16:00:00Z", "2026-12-18T01:00:00Z")]);
    const rows = await entries(h.sheet);
    expect(rows).toHaveLength(2);
    expect(rows.find(r => r.id === h.original)).toMatchObject({ event_id: h.master, work_date: DAY, schedule_conflict_reason: "moved", actual_end: "2026-12-17T00:30:00Z" });
    expect(rows.find(r => r.id !== h.original)).toMatchObject({ event_id: next, work_date: "2026-12-17", actual_time_confirmed: false });
  });

  it("leaves an ambiguous match alone when two replacement shifts claim the same original", async () => {
    const h = await household();
    const morning = await replacement(h.master, "2026-12-16T15:00:00Z");
    const evening = await replacement(h.master, "2026-12-16T23:00:00Z");
    await refresh(h, [shift(morning, DAY, "2026-12-16T15:00:00Z", "2026-12-16T20:00:00Z"), shift(evening, DAY, "2026-12-16T23:00:00Z", "2026-12-17T03:00:00Z")]);
    const rows = await entries(h.sheet);
    expect(rows).toHaveLength(3);
    expect(rows.find(r => r.id === h.original)).toMatchObject({ event_id: h.master, schedule_conflict_reason: "moved" });
  });

  it("keeps a legitimate second shift on the same day separate", async () => {
    const h = await household();
    const extra = randomUUID();
    await db.query("insert into events(id,start_at) values ($1,'2026-12-17T02:00:00Z')", [extra]);
    await refresh(h, [shift(h.master, DAY, "2026-12-16T15:30:00Z", "2026-12-17T01:30:00Z"), shift(extra, DAY, "2026-12-17T02:00:00Z", "2026-12-17T05:00:00Z")]);
    const rows = await entries(h.sheet);
    expect(rows).toHaveLength(2);
    expect(rows.find(r => r.id === h.original)).toMatchObject({ event_id: h.master, schedule_conflict_reason: null, actual_start: "2026-12-16T15:00:00Z" });
    expect(countedHours(rows)).toBe(12.5);
  });

  it("never touches a finalized timesheet", async () => {
    const h = await household("submitted");
    const next = await replacement(h.master, "2026-12-16T15:15:00Z");
    await refresh(h, [shift(next, DAY, "2026-12-16T15:15:00Z", "2026-12-17T01:15:00Z")]);
    const rows = await entries(h.sheet);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: h.original, event_id: h.master, occurrence_key: `${h.master}:${DAY}`, schedule_conflict_reason: null });
  });
});
