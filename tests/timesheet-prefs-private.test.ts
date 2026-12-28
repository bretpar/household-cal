import { existsSync, readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import {
  resolveTimesheetPrefs,
  writeMyTimesheetPref,
  readMyTimesheetPrefs,
} from "@/lib/timesheet-notification-prefs.server";

const sql = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const filename = "0110_timesheet_notification_preferences_private.sql";
const tracked = "../drizzle/migrations/" + filename;
const migration = sql(
  existsSync(new URL(tracked, import.meta.url)) ? tracked : "../drizzle/unapplied/" + filename,
);
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: rpc }));
const table = "ofc_timesheet_private.timesheet_notification_preferences";
const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const [fam, other, owner, carer] = [id(1), id(2), id(3), id(4)] as const;
const db = new PGlite();
const snapshot = async (name: string) =>
  (await db.query(`select * from ${name} order by family_id,user_id,event`)).rows;
let before: unknown[];
const rpc = {
  from() {
    throw new Error("Unexpected table access");
  },
  async rpc(name: string, args: Record<string, unknown>) {
    const params = Object.keys(args)
      .map((k, i) => k + " => $" + (i + 1))
      .join(",");
    return db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      const result = await tx.query<{ data: unknown }>(
        `select public.${name}(${params}) as data`,
        Object.values(args),
      );
      return result.rows[0]!;
    });
  },
};
beforeAll(async () => {
  await db.exec(sql("./fixtures/timesheet-prefs-private.sql"));
  await db.exec(sql("../drizzle/migrations/0109_timesheet_notification_preferences.sql"));
  await db.exec(`insert into public.timesheet_notification_preferences(user_id,family_id,event,email,push) values
    ('${owner}','${fam}','submitted',false,true),('${owner}','${fam}','resubmitted',false,false),
    ('${owner}','${other}','submitted',true,false),('${carer}','${fam}','ready',false,false)`);
  before = await snapshot("public.timesheet_notification_preferences");
  for (const [grant, error] of [
    [
      "create role extra_reader; grant select(email) on public.timesheet_notification_preferences to extra_reader",
      /unexpected timesheet preference ACL/i,
    ],
    ["grant service_role to authenticated", /unexpected effective/i],
    ["grant service_role to sandbox_exec with inherit false, set true", /unexpected effective/i],
  ] as const) {
    await expect(db.transaction((tx) => tx.exec(grant + "; " + migration))).rejects.toThrow(error);
    expect(await snapshot("public.timesheet_notification_preferences")).toEqual(before);
  }
  await db.transaction((tx) => tx.exec(migration));
});
afterAll(() => db.close());

it("retains rows and timestamps, removes public storage, and keeps RLS", async () => {
  expect(await snapshot(table)).toEqual(before);
  expect(
    (
      await db.query(`select relrowsecurity as rls, to_regclass('public.timesheet_notification_preferences') as old
    from pg_class where oid='${table}'::regclass`)
    ).rows,
  ).toEqual([{ rls: true, old: null }]);
});

it.each(["anon", "authenticated", "sandbox_exec"])(
  "denies %s every direct and RPC path",
  async (role) => {
    for (const statement of [
      `select * from ${table}`,
      `truncate ${table}`,
      `update ${table} set email=true`,
      `insert into ${table} default values`,
      `delete from ${table}`,
      `select public.read_timesheet_notification_prefs('${fam}','${owner}')`,
      `select public.save_timesheet_notification_pref('${fam}','${owner}','submitted','push',false,'{}')`,
    ])
      await expect(
        db.transaction((tx) => tx.exec(`set local role ${role}; ${statement}`)),
      ).rejects.toMatchObject({ code: "42501" });
  },
);

it("keeps trusted self-only RLS even with temporary fixture grants", async () => {
  await db.transaction(async (tx) => {
    await tx.exec(`grant usage on schema ofc_timesheet_private,auth to authenticated;
      grant select,update on ${table} to authenticated;
      set local role authenticated; set local fixture.uid='${owner}'; set local fixture.trusted='false'`);
    expect((await tx.query(`select * from ${table}`)).rows).toHaveLength(0);
    await tx.exec("set local fixture.trusted='true'");
    expect((await tx.query(`select user_id from ${table}`)).rows).toEqual(
      Array(3).fill({ user_id: owner }),
    );
    expect((await tx.query(`update ${table} set email=true returning *`)).rows).toHaveLength(0);
    await tx.exec(`reset role; revoke select,update on ${table} from authenticated;
      revoke usage on schema ofc_timesheet_private,auth from authenticated`);
  });
});

it("rejects untrusted account access before using a service client", async () => {
  await expect(
    readMyTimesheetPrefs({ ...rpc, rpc: async () => ({ data: false }) }, owner, { role: "owner" }),
  ).rejects.toThrow("Trusted");
});

it("updates only the requested owner's channel in one household via the server adapter", async () => {
  const userDb = {
    ...rpc,
    async rpc(name: string, args: any) {
      if (name === "session_trusted") return { data: true };
      if (name !== "is_family_owner") throw new Error(name);
      return { data: args._family_id === fam };
    },
  };
  const change = {
    family_id: fam,
    role: "owner",
    event: "submitted",
    channel: "email",
    enabled: true,
  } as const;
  await expect(
    readMyTimesheetPrefs(userDb, owner, { ...change, family_id: id(8) }),
  ).rejects.toThrow("owner");
  await expect(
    writeMyTimesheetPref(userDb, owner, { ...change, family_id: id(8) }),
  ).rejects.toThrow("owner");
  expect((await readMyTimesheetPrefs(userDb, owner, change)).prefs.submitted?.email).toBe(false);
  const result = await writeMyTimesheetPref(userDb, owner, change);
  expect(result.prefs).toEqual({
    submitted: { email: true, push: true },
    resubmitted: { email: false, push: false },
  });
  expect(await resolveTimesheetPrefs(rpc, other, owner, ["submitted"])).toEqual({
    submitted: { email: true, push: false },
  });
  expect(await resolveTimesheetPrefs(rpc, fam, carer, ["ready"])).toEqual({
    ready: { email: false, push: false },
  });
});

it("checks membership, event, channel and eligibility and preserves seeded opt-outs", async () => {
  const args = {
    _family: fam,
    _user: carer,
    _event: "approved",
    _channel: "email",
    _enabled: true,
    _seed: JSON.stringify(
      Object.fromEntries(
        ["ready", "reminder", "correction", "approved"].map((e) => [
          e,
          { email: true, push: false },
        ]),
      ),
    ),
  };
  const save = (patch = {}) => rpc.rpc("save_timesheet_notification_pref", { ...args, ...patch });
  for (const patch of [
    { _family: other },
    { _event: "submitted" },
    { _user: owner },
    { _channel: "other" },
  ])
    await expect(save(patch)).rejects.toMatchObject({ code: "42501" });
  expect((await save()).data).toBe(true);
  await save({ _enabled: false });
  await save({ _channel: "push", _enabled: true });
  expect(await resolveTimesheetPrefs(rpc, fam, carer, ["approved"])).toEqual({
    approved: { email: false, push: true },
  });
  await save({ _channel: "push", _enabled: false });
  await save();
  expect(await resolveTimesheetPrefs(rpc, fam, carer, ["ready", "approved"])).toEqual({
    ready: { email: false, push: false },
    approved: { email: true, push: false },
  });
  await db.exec("update public.family_members set timesheets_enabled=false");
  await expect(save()).rejects.toMatchObject({ code: "42501" });
  await db.exec(`delete from public.family_users where user_id='${carer}'`);
  expect(
    (await rpc.rpc("read_timesheet_notification_prefs", { _family: fam, _user: carer })).data,
  ).toEqual([]);
});
