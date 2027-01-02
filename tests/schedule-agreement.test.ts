import { ownerRows } from "@/lib/schedule-owner-review";
import { emptyDraft, scheduleRows } from "@/lib/schedule-review-mobile";
import { expect, it } from "vitest";
import { randomUUID as uuid } from "node:crypto";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { existingToProposal, type ScheduleDraft } from "@/lib/schedule-builder";
import { planPublish } from "@/lib/schedule-publish";
import { agreementCommand } from "@/lib/schedule-agreement";
import {
  review,
  transition,
  type State,
  type Actor,
  type Snapshot,
} from "@/lib/schedule-agreement-engine.server";
import {
  publishFinalAgreement,
  type PublicationStore,
} from "@/lib/schedule-agreement-publication.server";
import {
  readAgreement,
  retryAgreementPublication,
  submitAgreement,
} from "@/lib/schedule-agreement.server";

const owner = { userId: uuid(), memberId: null };
const a = { userId: uuid(), memberId: uuid() },
  b = { userId: uuid(), memberId: uuid() };
const roster = { [a.memberId]: a.userId, [b.memberId]: b.userId };
const date = "2099-05-03",
  month = "2099-05",
  source = uuid(),
  eventId = uuid(),
  stamp = "2026-01-01T00:00:00Z";
const scope = { familyId: uuid(), agreementId: uuid(), month };
const original = {
  date,
  endDate: date,
  title: "Morning",
  start: "09:00",
  end: "11:00",
  allDay: false,
  eventId,
  key: eventId + ":" + date,
  startAt: date + "T09:00:00Z",
  splitFromEventId: null,
  splitFromDate: null,
  assignment: { kind: "caregiver" as const, family_member_id: a.memberId },
};
const first = { ...existingToProposal(original, uuid()), end: "12:00" };
const second = {
  date,
  title: "Private B",
  id: uuid(),
  start: "13:00",
  end: "15:00",
  assignment: { kind: "caregiver" as const, family_member_id: b.memberId },
};
const saved = { shifts: [first, second] };
const propose = {
  action: "propose",
  previewId: uuid(),
  draftId: uuid(),
  draftRevision: 3,
  comments: [{ date, text: "Private note", memberId: b.memberId }],
};
const accept = { action: "accept", version: 1 };
const counter = {
  action: "counter",
  version: 1,
  edits: [{ kind: "remove", id: first.id }],
  comments: [{ date, text: "Unavailable" }],
};
function command(data: object) {
  return agreementCommand.parse({ ...scope, requestId: uuid(), ...data });
}
async function plan(_owner: string, content: ScheduleDraft = saved): Promise<Snapshot> {
  const plan = planPublish(content, [original]);
  for (const op of plan.ops) if (op.original) op.original.eventVersion = stamp;
  return {
    draft: { id: propose.draftId, revision: 3, content },
    plan,
    timeZone: "UTC",
    babysitterSourceId: source,
    eventVersions: { [eventId]: stamp },
  };
}
function act(state: State | null, actor: Actor, data: object, planner = plan) {
  return transition(state, actor, command(data), planner, async (ids) =>
    Object.fromEntries(ids.map((id) => [id, roster[id]!])),
  );
}
const open = () => act(null, owner, propose);

it("blocks reads and writes before database access", async () => {
  for (const fn of [readAgreement, submitAgreement, retryAgreementPublication])
    await expect(
      fn(
        {
          from() {
            throw Error("db");
          },
        },
        owner.userId,
        {},
      ),
    ).rejects.toThrow("disabled");
});
it("requires every caregiver on the same version and closes permanently", async () => {
  const s = await act(await open(), a, accept);
  expect(s.status).toBe("awaiting_caregivers");
  await expect(act(s, a, accept)).rejects.toThrow();
  const done = await act(s, b, accept);
  expect(done.status).toBe("agreed");
  await expect(act(done, a, counter)).rejects.toThrow();
});
it("resets approvals on removal, alternates turns and keeps the saved draft intact", async () => {
  const s = await act(await act(await open(), b, accept), a, counter);
  expect(s.accepted).toEqual([a.memberId]);
  expect(s.ops[0]?.kind).toBe("exclude");
  expect(saved.shifts).toHaveLength(2);
  await expect(act(s, b, { ...accept, version: 2 })).rejects.toThrow();
  await expect(act(s, owner, accept)).rejects.toThrow("Stale");
  const next = await act(s, owner, { ...accept, version: 2 });
  expect(next.status).toBe("awaiting_caregivers");
  expect((await act(next, b, { ...accept, version: 2 })).status).toBe("agreed");
});
it("supports own changes and additions, then owner revision and fresh approvals", async () => {
  const s = await act(await open(), a, {
    ...counter,
    edits: [
      { kind: "change", id: first.id, date, start: "08:00", end: "12:00", title: "Early" },
      { kind: "add", date, start: "16:00", end: "17:00", title: "Extra" },
    ],
  });
  expect(s.draft.shifts.at(-1)?.assignment).toEqual(first.assignment);
  const next = await act(s, owner, { action: "revise", version: 2, draft: saved, comments: [] });
  expect(next.accepted).toEqual([]);
  expect(next.version).toBe(3);
  expect(next.comments.at(-1)?.version).toBe(2);
  const ownerView = review(next, owner);
  if (ownerView.role !== "owner") throw Error();
  expect(ownerRows(ownerView, emptyDraft()).map((r) => r.kind)).toEqual([
    "modified",
    "confirmed",
    "removed",
  ]);
  expect(review(next, a)).not.toHaveProperty("previousChanges");
});
it("redacts private data and rejects spoofing, unrelated users and cross-caregiver edits", async () => {
  const s = await open();
  const view = JSON.stringify(review(s, a));
  for (const secret of [eventId, b.memberId, "Private", second.id, owner.userId])
    expect(view).not.toContain(secret);
  expect(() => review(s, { ...a, userId: uuid() })).toThrow();
  await expect(
    act(s, a, { ...counter, edits: [{ kind: "remove", id: second.id }] }),
  ).rejects.toThrow();
  await expect(act(null, b, propose)).rejects.toThrow();
  await expect(act(s, owner, accept)).rejects.toThrow();
  expect(() => command({ ...counter, memberId: b.memberId })).toThrow();
  await expect(
    act(s, a, { ...counter, comments: [{ date: "2099-06-01", text: "other" }] }),
  ).rejects.toThrow();
});
it("requires both sides of a reassignment and hides the other side", async () => {
  const s = await act(null, owner, propose, async (id) =>
    plan(id, { shifts: [{ ...first, assignment: second.assignment }] }),
  );
  expect(s.required).toEqual([a.memberId, b.memberId]);
  expect(review(s, a)).toMatchObject({ changes: [{ after: null, editable: false }] });
  expect(review(s, b)).toMatchObject({ changes: [{ before: null, editable: false }] });
  await expect(act(s, a, counter)).rejects.toThrow();
});
it("fails closed on stale snapshots, roster changes, and planner protections", async () => {
  const s = await open();
  await expect(act({ ...s, draftRevision: 1 }, a, accept)).rejects.toThrow("Stale");
  await expect(act({ ...s, versions: {} }, a, accept)).rejects.toThrow("Stale");
  await expect(
    act({ ...s, roster: { ...roster, [b.memberId]: uuid() } }, a, accept),
  ).rejects.toThrow();
  await expect(
    act(s, a, accept, async (id) => {
      const snap = await plan(id);
      snap.plan.ops[0]!.kind = "conflict";
      return snap;
    }),
  ).rejects.toThrow("requires review");
});

async function fixture(pilot = true) {
  const db = new PGlite();

  await db.exec(`
      create role anon; create role authenticated; create role service_role bypassrls;
      create function lock_timesheet_household(uuid) returns void language sql as 'select pg_advisory_xact_lock(1)';
      create table profiles(id uuid primary key,display_name text);
      create table families(id uuid primary key,timezone text,babysitter_calendar_source_id uuid);
      create table family_users(id uuid,family_id uuid,user_id uuid,role text,family_member_id uuid);
      create table babysitter_access_profiles(family_user_id uuid,family_id uuid);
      create table family_members(id uuid,family_id uuid,role text,active boolean,removed_at timestamp);
      create table babysitter_schedule_drafts(id uuid,family_id uuid,month date,revision int);
      create table events(id uuid,family_id uuid,updated_at timestamptz,calendar_source_id uuid);
      create table timesheets(id uuid,status text);
      create table timesheet_entries(family_id uuid,timesheet_id uuid,occurrence_key text,event_id uuid,work_date date,
        actual_time_confirmed boolean,paid_hours numeric,paid_note text,owner_edited_at timestamp,note text);
    `);

  const f = scope.familyId;
  await db.exec(`
      insert into families values ('${f}','UTC','${source}');
      insert into family_users values(gen_random_uuid(),'${f}','${owner.userId}','owner',null);
      insert into babysitter_schedule_drafts values('${propose.draftId}','${f}','${month}-01',3);
      insert into events values('${eventId}','${f}','${stamp}','${source}');
    `);
  for (const who of [a, b])
    await db.exec(`
      insert into family_users values('${who.userId}','${f}','${who.userId}','viewer','${who.memberId}');
      insert into family_members values('${who.memberId}','${f}','caregiver',true,null);
      insert into babysitter_access_profiles values('${who.userId}','${f}');
    `);
  await db.exec(`
      alter table babysitter_schedule_drafts add content jsonb;
      alter table events alter column id set default gen_random_uuid(), add title text,add start_at timestamptz,
        add end_at timestamptz,add recurrence_rule text,add excluded_dates date[],add all_day boolean,
        add last_change_source text,add event_type text;
      create table babysitter_shifts(family_id uuid,event_id uuid,assignment text,assignee_member_id uuid,family_user_id uuid);
      create table timesheet_reconcile_jobs(family_id uuid,member_ids uuid[]);
      create table babysitter_schedule_publish_runs(id uuid default gen_random_uuid(),family_id uuid,draft_id uuid,
        month date,draft_revision int,status text,started_by uuid,completed_at timestamptz);
      create table babysitter_schedule_publish_previews(id uuid default gen_random_uuid(),family_id uuid,draft_id uuid,
        draft_revision int,created_by uuid,plan jsonb,event_versions jsonb);
      create table babysitter_schedule_publish_ops(id uuid default gen_random_uuid(),family_id uuid,run_id uuid,draft_id uuid,
        draft_revision int,op_key text,draft_shift_id uuid,kind text,status text,payload jsonb,event_id uuid,
        updated_at timestamptz,last_error text,unique(family_id,op_key));
    `);
  await db.exec(readFileSync("drizzle/migrations/0048_chain_publish_series_versions.sql", "utf8"));
  if (pilot) {
    await db.exec(
      "BEGIN;" +
        readFileSync("drizzle/migrations/0111_schedule_agreements.sql", "utf8") +
        "COMMIT;",
    );
    await db.exec(managementSql);
    await db.query("insert into schedule_agreement_households values ($1)", [f]);
  }
  const s = await open(),
    req = command(propose);
  const append = (actor: Actor, seq: number, data: object, state: State) =>
    db.query("select append_schedule_agreement($1,$2,$3,$4)", [
      actor.userId,
      seq,
      JSON.stringify(data),
      JSON.stringify(state),
    ]);

  const args = [f, month + "-01", scope.agreementId];
  async function scalar<T>(sql: string, params: unknown[] = []): Promise<T> {
    const row = await db.query<{ v: T }>(sql, params);
    return row.rows[0]!.v;
  }
  const store: PublicationStore = {
    claim: () => scalar("select claim_schedule_agreement($1,$2,$3) v", args),
    finish: (token, ready) =>
      scalar("select finish_schedule_agreement($1,$2,$3,$4,$5) v", [...args, token, ready]),
    status: () => scalar("select status v from schedule_agreement_publications"),
    plan: (state) => plan(state.ownerId, state.draft),
  };
  const count = (name: string) => scalar<number>("select count(*)::int v from " + name);
  async function agree() {
    await append(owner, 0, req, s);
    const next = await act(s, a, accept);
    await append(a, 1, command(accept), next);
    expect(await count("schedule_agreement_publications")).toBe(0);
    const final = await act(next, b, accept),
      cmd = command(accept);
    await Promise.all([append(b, 2, cmd, final), append(b, 2, cmd, final)]);
    expect(await count("schedule_agreement_publications")).toBe(1);
    expect(await store.status()).toBe("agreed");
  }
  return { db, append, s, req, store, agree, count, scalar };
}

it("persists only service-side snapshots with atomic retries, stale writers and protected hours fenced", async () => {
  const { db, append, s, req } = await fixture();
  const f = scope.familyId;
  try {
    await append(owner, 0, req, s);
    const list = (family: string, user: string) =>
      db.query("select * from caregiver_agreement_scopes($1,$2)", [family, user]);
    expect((await list(f, a.userId)).rows).toHaveLength(1);
    expect((await list(f, owner.userId)).rows).toHaveLength(0);
    expect((await list(uuid(), a.userId)).rows).toHaveLength(0);
    await append(owner, 0, req, s);
    await expect(append(owner, 0, { ...req, comments: [] }, s)).rejects.toThrow("reused");
    const next = await act(s, a, accept);
    await append(a, 1, command(accept), next);
    await expect(append(b, 1, command(accept), await act(s, b, accept))).rejects.toThrow("Stale");
    await db.exec(`insert into timesheets values(gen_random_uuid(),'draft');
      insert into timesheet_entries select '${f}',id,null,'${eventId}','${date}',true,null,null,null,null from timesheets`);
    await expect(append(b, 2, command(accept), await act(next, b, accept))).rejects.toThrow(
      "protected",
    );
    expect((await db.query("select * from schedule_agreement_log")).rows).toHaveLength(2);
    await db.exec("set role authenticated");
    await expect(db.query("select * from schedule_agreement_log")).rejects.toThrow(
      "permission denied",
    );
    await expect(append(owner, 0, req, s)).rejects.toThrow("permission denied");
    await expect(list(f, a.userId)).rejects.toThrow("permission denied");
  } finally {
    await db.close();
  }
});

it("allows comment-only counters, rejects unchanged edits and agrees on owner acceptance for one caregiver", async () => {
  const one = await act(null, owner, { ...propose, comments: [] }, async (id) =>
    plan(id, { shifts: [first] }),
  );
  await expect(
    act(one, a, {
      ...counter,
      comments: [],
      edits: [
        {
          kind: "change",
          id: first.id,
          date,
          start: first.start,
          end: first.end,
          title: first.title,
        },
      ],
    }),
  ).rejects.toThrow("Empty revision");
  const response = await act(one, a, { ...counter, edits: [] });
  expect(response.version).toBe(2);
  expect((await act(response, owner, { ...accept, version: 2 })).status).toBe("agreed");
});

it("cannot convert a cross-household response or a stale counter into an approval", async () => {
  const s = await open();
  await expect(act(s, a, { ...accept, familyId: uuid() })).rejects.toThrow("Stale");
  await expect(act(await act(s, a, counter), b, accept)).rejects.toThrow("Stale");
});

it("queues only final acceptance, fences concurrent workers and recovers a lost commit response", async () => {
  const { db, store, agree, count, scalar } = await fixture();
  try {
    await agree();
    const interrupted = await store.claim();
    expect(interrupted.token).toBeTruthy();
    expect(await publishFinalAgreement(scope, store)).toBe("publishing");
    await db.exec(
      "update schedule_agreement_publications set available_at=now()-interval '1 second'",
    );
    const attempt = await store.claim();
    expect(await store.finish(interrupted.token!, true)).toBe("publishing");
    expect(await count("babysitter_schedule_publish_runs")).toBe(0);
    const lost = {
      ...store,
      claim: async () => attempt,
      finish: async (token: string, ready: boolean) => {
        const result = await store.finish(token, ready);
        if (ready) throw Error("lost response");
        return result;
      },
    };
    expect(await publishFinalAgreement(scope, lost)).toBe("published");
    expect(await publishFinalAgreement(scope, store)).toBe("published");
    expect(await count("babysitter_schedule_publish_runs")).toBe(1);
    expect(await scalar("select started_by v from babysitter_schedule_publish_runs")).toBe(
      owner.userId,
    );
    expect(await count("babysitter_schedule_publish_ops")).toBe(2);
    expect(await count("events")).toBe(2);
    expect(await count("timesheet_reconcile_jobs")).toBe(1);
    expect(await scalar("select content->'shifts' v from babysitter_schedule_drafts")).toEqual([]);
    await db.exec("set role authenticated");
    await expect(store.claim()).rejects.toThrow("permission denied");
    await expect(store.finish(attempt.token!, true)).rejects.toThrow("permission denied");
  } finally {
    await db.close();
  }
});

it("rolls back the entire batch on second shift failure and retries exactly once", async () => {
  const { db, store, agree, count, scalar } = await fixture();
  try {
    await agree();
    await db.exec(
      "alter table events add constraint simulated_failure check(title <> 'Private B')",
    );
    expect(await publishFinalAgreement(scope, store)).toBe("publication_failed");
    expect(await store.status()).toBe("publication_failed");
    expect(await scalar("select title v from events")).toBeNull();
    expect(await scalar("select revision v from babysitter_schedule_drafts")).toBe(3);
    for (const table of [
      "babysitter_schedule_publish_runs",
      "babysitter_schedule_publish_ops",
      "timesheet_reconcile_jobs",
    ])
      expect(await count(table)).toBe(0);
    await db.exec("alter table events drop constraint simulated_failure");
    expect(await publishFinalAgreement(scope, store)).toBe("published");
    expect(await count("events")).toBe(2);
  } finally {
    await db.close();
  }
});

it("rechecks planning, intervening calendar changes, roles, hours and draft revision before committing", async () => {
  const { db, store, agree, count } = await fixture();
  try {
    await agree();
    const conflict = await plan(owner.userId);
    conflict.plan.ops[0]!.kind = "conflict";
    expect(await publishFinalAgreement(scope, { ...store, plan: async () => conflict })).toBe(
      "publication_failed",
    );
    for (const [change, restore, reason] of [
      [
        "update family_users set role='viewer' where role='owner'",
        "update family_users set role='owner' where role='viewer' and family_member_id is null",
        "Owner changed",
      ],
      [
        "update family_members set active=false",
        "update family_members set active=true",
        "Caregiver changed",
      ],
      [
        "update babysitter_schedule_drafts set revision=4",
        "update babysitter_schedule_drafts set revision=3",
        "Stale draft",
      ],
      [
        `insert into events(family_id,calendar_source_id) values('${scope.familyId}','${source}')`,
        `delete from events where id<>'${eventId}'`,
        "Calendar changed",
      ],
      [
        `insert into timesheets values(gen_random_uuid(),'approved');insert into timesheet_entries select '${scope.familyId}',id,null,'${eventId}','${date}',false,null,null,null,null from timesheets`,
        "delete from timesheet_entries",
        "protected",
      ],
    ] as const) {
      const lease = await store.claim();
      await db.exec(change);
      await expect(store.finish(lease.token!, true)).rejects.toThrow(reason);
      await store.finish(lease.token!, false);
      await db.exec(restore);
    }
    expect(await count("babysitter_schedule_publish_runs")).toBe(0);
  } finally {
    await db.close();
  }
});

it("publishes the counterproposal removal only after owner and second caregiver accept version two", async () => {
  const { db, store, append, s, req, count, scalar } = await fixture();
  try {
    await append(owner, 0, req, s);
    const v2 = await act(s, a, counter);
    await append(a, 1, command(counter), v2);
    const approval = { ...accept, version: 2 };
    const ownerApproved = await act(v2, owner, approval);
    await append(owner, 2, command(approval), ownerApproved);
    expect(await count("schedule_agreement_publications")).toBe(0);
    expect(await scalar("select id v from events")).toBe(eventId);
    const done = await act(ownerApproved, b, approval);
    await expect(append(a, 3, command(approval), done)).rejects.toThrow("Invalid caregiver");
    await append(b, 3, command(approval), done);
    expect(await publishFinalAgreement(scope, store)).toBe("published");
    expect(await count("events")).toBe(1);
    expect(await scalar("select title v from events")).toBe(second.title);
    expect(await scalar("select content->'removals' v from babysitter_schedule_drafts")).toEqual(
      [],
    );
  } finally {
    await db.close();
  }
});

it("recovers only private actor drafts and fences stale writes, approvals, version changes and direct clients", async () => {
  const { db, append, req, s, count, scalar } = await fixture();
  try {
    await append(owner, 0, req, s);
    const save = (actor: Actor, version: number, text: string, revision = 0, other = {}) =>
      scalar("select save_schedule_review_draft($1,$2) v", [
        actor.userId,
        JSON.stringify({
          ...scope,
          version,
          revision,
          draft: { comments: { [date]: text }, edits: {} },
          ...other,
        }),
      ]);
    const read = (actor: Actor, version: number) =>
      scalar(
        "select content v from schedule_review_drafts where actor_id=$1 and family_id=$2 and month=$3 and agreement_id=$4 and version=$5",
        [actor.userId, scope.familyId, month + "-01", scope.agreementId, version],
      );
    await expect(save(owner, 1, "no")).rejects.toThrow();
    await expect(save({ ...a, userId: uuid() }, 1, "no")).rejects.toThrow();
    await expect(save(a, 1, "no", 0, { familyId: uuid() })).rejects.toThrow();
    await expect(save(a, 1, "no", 0, { agreementId: uuid() })).rejects.toThrow();
    expect(await save(a, 1, "only A")).toBe(1);
    expect(await save(b, 1, "only B")).toBe(1);
    expect(await save(a, 1, "only A updated", 1)).toBe(2);
    await expect(save(a, 1, "stale", 1)).rejects.toThrow("Draft changed");
    expect(await read(a, 1)).toMatchObject({ comments: { [date]: "only A updated" } });
    expect(await read(b, 1)).toMatchObject({ comments: { [date]: "only B" } });
    const approved = await act(s, b, accept);
    await expect(append(b, 1, command(accept), approved)).rejects.toThrow("Private draft changed");
    await append(b, 1, command({ ...accept, recoveryRevision: 1 }), approved);
    expect(await count("schedule_review_drafts")).toBe(1);
    await expect(save(b, 1, "no")).rejects.toThrow();
    const v2 = await act(approved, a, counter);
    await append(a, 2, command({ ...counter, recoveryRevision: 2 }), v2);
    expect(await count("schedule_review_drafts")).toBe(0);
    await expect(save(a, 1, "late")).rejects.toThrow("Stale agreement");
    expect(await save(owner, 2, "owner only")).toBe(1);
    expect(await read(owner, 2)).toMatchObject({ comments: { [date]: "owner only" } });
    await db.exec("set role authenticated");
    await expect(db.query("select * from schedule_review_drafts")).rejects.toThrow(
      "permission denied",
    );
    await expect(save(owner, 2, "forged", 1)).rejects.toThrow("permission denied");
    await db.exec("reset role");
    await append(
      owner,
      3,
      command({ ...accept, version: 2, recoveryRevision: 1 }),
      await act(v2, owner, { ...accept, version: 2 }),
    );
    expect(await count("schedule_review_drafts")).toBe(0);
  } finally {
    await db.close();
  }
});

it("owner sees exact changes from the last offer, including a withdrawn addition and a caregiver note", async () => {
  const s = await open();
  const v2 = await act(s, b, {
    ...counter,
    edits: [
      { kind: "remove", id: second.id },
      { kind: "add", date, start: "16:00", end: "17:00", title: "Evening" },
    ],
  });
  expect(review(v2, owner)).toMatchObject({
    counter: {
      memberId: b.memberId,
      changes: [
        { before: { title: "Private B" }, after: null },
        { before: null, after: { title: "Evening" } },
      ],
    },
  });
  expect(review(v2, a)).not.toHaveProperty("counter");
  expect(v2.comments.at(-1)).toMatchObject({ author: "caregiver", memberId: b.memberId });
  const v3 = await act(v2, owner, {
    action: "revise",
    version: 2,
    comments: [{ memberId: b.memberId, date, text: "Could you start earlier?" }],
  });
  expect(v3.counter).toBeUndefined();
  expect(v3.accepted).toEqual([]);
});

it("final owner acceptance runs the existing protected publisher once for the countered time", async () => {
  const { db, append, store, count, scalar } = await fixture();
  try {
    const request = command({ ...propose, comments: [] });
    const one = await act(null, owner, { ...propose, comments: [] }, (id) =>
      plan(id, { shifts: [first] }),
    );
    await append(owner, 0, request, one);
    const change = {
      ...counter,
      edits: [
        { kind: "change", id: first.id, date, start: "08:00", end: "12:00", title: "Morning" },
      ],
    };
    const v2 = await act(one, a, change);
    await append(a, 1, command(change), v2);
    expect(v2.counter?.changes[0]).toMatchObject({
      before: { start: "09:00" },
      after: { start: "08:00" },
    });
    expect(await count("schedule_agreement_publications")).toBe(0);
    const response = { ...accept, version: 2 };
    await append(owner, 2, command(response), await act(v2, owner, response));
    expect(await publishFinalAgreement(scope, store)).toEqual("published");
    expect(await publishFinalAgreement(scope, store)).toEqual("published");
    expect(
      await scalar("select extract(hour from start_at at time zone 'UTC')::int v from events"),
    ).toBe(8);
    expect(await count("babysitter_schedule_publish_runs")).toBe(1);
  } finally {
    await db.close();
  }
});

it("routes each turn once, cancels old notices and notifies everyone only after publication", async () => {
  const { db, s, req, append, store } = await fixture();
  try {
    const rows = async (user: Actor, notice: string | null = null, family = scope.familyId) =>
      (
        await db.query<{ id: string; kind: string; version: number }>(
          "select * from schedule_notice_inbox($1,$2,array[$3]::uuid[],$4)",
          [user.userId, user.memberId ? "caregiver" : "owner", family, notice],
        )
      ).rows;
    const claim = async () =>
      (
        await db.query<{ id: string; recipient: string; lease: string }>(
          "select * from claim_schedule_emails()",
        )
      ).rows;
    const live = async (c: { id: string; lease: string }) =>
      (await db.query<{ live: boolean }>("select schedule_email_live($1,$2) live", [c.id, c.lease]))
        .rows[0]?.live;
    await append(owner, 0, req, s);
    await append(owner, 0, req, s);
    const first = (await rows(a))[0]!;
    expect(first.kind).toBe("review");
    expect(await rows(owner)).toEqual([]);
    expect(await rows(a, first.id, uuid())).toEqual([]);
    expect(await rows(b, first.id)).toEqual([]);
    const initial = await claim();
    expect(initial).toHaveLength(2);
    expect(await claim()).toHaveLength(0);
    expect(await live(initial[0]!)).toBe(true);
    const approved = await act(s, b, accept);
    await append(b, 1, command(accept), approved);
    expect(await rows(b)).toEqual([]);
    expect(await live(initial.find((c) => c.recipient === b.userId)!)).toBe(false);
    expect(await rows(a)).toEqual([first]);
    expect(await claim()).toHaveLength(0);
    const revised = await act(approved, a, counter);
    await append(a, 2, command(counter), revised);
    expect(await rows(a, first.id)).toEqual([]);
    expect(await live(initial.find((c) => c.recipient === a.userId)!)).toBe(false);
    expect(await rows(owner)).toMatchObject([{ version: 2, kind: "review" }]);
    expect(await claim()).toMatchObject([{ recipient: owner.userId }]);
    const ok = { ...accept, version: 2 };
    const next = await act(revised, owner, ok);
    await append(owner, 3, command(ok), next);
    expect(await rows(owner)).toEqual([]);
    expect(await rows(a)).toEqual([]);
    expect(await rows(b)).toMatchObject([{ version: 2, kind: "review" }]);
    expect(await claim()).toMatchObject([{ recipient: b.userId }]);
    await append(b, 4, command(ok), await act(next, b, ok));
    for (const actor of [owner, a, b]) expect(await rows(actor)).toHaveLength(0);
    const job = await store.claim();
    await store.finish(job.token!, false);
    expect(await claim()).toHaveLength(0);
    expect(await publishFinalAgreement(scope, store)).toBe("published");
    expect(await publishFinalAgreement(scope, store)).toBe("published");
    for (const actor of [owner, a, b])
      expect(await rows(actor)).toMatchObject([{ kind: "published", version: 2 }]);
    expect(await claim()).toHaveLength(3);
    expect(await claim()).toHaveLength(0);
    const published = (await rows(a))[0]!;
    await db.query("select schedule_notice_seen($1,$2)", [b.userId, published.id]);
    expect(await rows(a)).toHaveLength(1);
    await db.query("select schedule_notice_seen($1,$2)", [a.userId, published.id]);
    expect(await rows(a)).toHaveLength(0);
    expect(await rows(a, published.id)).toHaveLength(1);
  } finally {
    await db.close();
  }
});

it("honors each recipient's email choices, revocation, stale drafts and service-only access", async () => {
  const { db, append, s, req, scalar } = await fixture();
  try {
    const pref = (who: string, kind: string, enabled: boolean) =>
      db.query("select schedule_notice_prefs($1,$2,$3,$4)", [who, scope.familyId, kind, enabled]);
    const inbox = () =>
      scalar<number>(
        "select count(*)::int v from schedule_notice_inbox($1,'caregiver',array[$2]::uuid[])",
        [a.userId, scope.familyId],
      );
    await expect(pref(uuid(), "review", true)).rejects.toThrow("Unavailable");
    await pref(a.userId, "review", false);
    await append(owner, 0, req, s);
    expect(await inbox()).toBe(1);
    const claims = (
      await db.query<{ id: string; lease: string; recipient: string }>(
        "select * from claim_schedule_emails($1,$2)",
        [scope.familyId, scope.agreementId],
      )
    ).rows;
    expect(claims).toMatchObject([{ recipient: b.userId }]);
    const original = claims[0]!;
    await db.exec("update schedule_private.notices set available_at=now()-interval '1 minute'");
    const c = (
      await db.query<{ id: string; lease: string }>("select * from claim_schedule_emails()")
    ).rows[0]!;
    expect(c.id).toBe(original.id);
    expect(c.lease).not.toBe(original.lease);
    await db.query("select finish_schedule_email($1,$2,'sent')", [original.id, original.lease]);
    expect(await scalar("select schedule_email_live($1,$2) v", [c.id, c.lease])).toBe(true);
    await pref(b.userId, "review", false);
    expect(await scalar("select schedule_email_live($1,$2) v", [c.id, c.lease])).toBe(false);
    await pref(b.userId, "review", true);
    expect((await db.query("select * from claim_schedule_emails()")).rows).toHaveLength(0);
    await db.exec("update babysitter_schedule_drafts set revision=4");
    expect(await inbox()).toBe(0);
    await db.exec(
      "update babysitter_schedule_drafts set revision=3;update family_members set active=false",
    );
    expect(await inbox()).toBe(0);
    await db.exec("set role authenticated");
    await expect(inbox()).rejects.toThrow("permission denied");
    await expect(pref(a.userId, "published", true)).rejects.toThrow("permission denied");
    await expect(db.query("select * from claim_schedule_emails()")).rejects.toThrow(
      "permission denied",
    );
    await expect(db.query("select * from schedule_private.notices")).rejects.toThrow(
      "permission denied",
    );
  } finally {
    await db.close();
  }
});

it("compares each caregiver to the preceding offer and retains it across approvals", async () => {
  const v2 = await act(await open(), a, {
    ...counter,
    edits: [
      { kind: "change", id: first.id, date, start: "08:30", end: "12:00", title: first.title },
      { kind: "add", date, start: "16:00", end: "17:00", title: "Extra" },
    ],
  });
  const extra = v2.draft.shifts.at(-1)!;
  const revised = { ...first, start: "08:45" };
  for (const keep of [true, false]) {
    const v3 = await act(v2, owner, {
      action: "revise",
      version: 2,
      comments: [],
      draft: { shifts: [revised, second, ...(keep ? [extra] : [])] },
    });
    const accepted = await act(v3, b, { action: "accept", version: 3 });
    for (const state of [v3, accepted]) {
      const own = review(state, a);
      const other = review(state, b);
      if (own.role !== "caregiver" || other.role !== "caregiver") throw Error("Unexpected role");
      expect(own.changes).toMatchObject([
        { id: first.id, before: { start: "08:30" }, after: { start: "08:45" } },
        {
          id: extra.id,
          before: { title: "Extra" },
          after: keep ? { title: "Extra" } : null,
          editable: keep,
        },
      ]);
      expect(scheduleRows(own, emptyDraft()).map((r) => r.kind)).toEqual([
        "modified",
        keep ? "confirmed" : "removed",
      ]);
      expect(scheduleRows(other, emptyDraft())).toMatchObject([
        { id: second.id, kind: "confirmed" },
      ]);
      expect(JSON.stringify(other)).not.toContain(extra.id);
      expect(JSON.stringify(own)).not.toContain(second.id);
    }
  }
});

it("migrates the 0110 fixture once and pauses leased work on household rollback", async () => {
  const { db, store, agree, append, req, s, count, scalar } = await fixture(false);
  try {
    const { drizzle } = await import("drizzle-orm/pglite");
    const { PgDialect } = await import("drizzle-orm/pg-core");
    const { readMigrationFiles } = await import("drizzle-orm/migrator");
    const config = { migrationsFolder: "drizzle/migrations" };
    // Replay the two predecessor migrations with the provider defaults
    // from the private Timesheet preference fixture.
    const defaults = readFileSync("tests/fixtures/timesheet-prefs-private.sql", "utf8");
    await db.exec(`
      create role sandbox_exec bypassrls;
      create schema auth;
      create function auth.uid() returns uuid language sql as 'select null::uuid';
      create function public.session_trusted() returns boolean language sql as 'select true';
      alter table family_users add unique (family_id,user_id);
      alter table family_members add timesheets_enabled boolean;
      ${defaults.slice(defaults.indexOf("ALTER DEFAULT PRIVILEGES"))}
    `);
    await db.exec(
      readFileSync("drizzle/migrations/0109_timesheet_notification_preferences.sql", "utf8"),
    );
    await db.query(
      "insert into timesheet_notification_preferences(user_id,family_id,event,email,push) values($1,$2,'submitted',false,true)",
      [owner.userId, scope.familyId],
    );
    await db.transaction((tx) =>
      tx.exec(
        readFileSync(
          "drizzle/migrations/0110_timesheet_notification_preferences_private.sql",
          "utf8",
        ),
      ),
    );
    // This 0110 fixture models agreement rollout through enrollment. The push
    // and Google fixtures supply their own private schema and publication.
    const enrollment = journal.entries.find((entry) => entry.tag === "0113_schedule_enrollment")!;
    const history = readMigrationFiles(config).slice(0, enrollment.idx + 1);
    const baseline = history[110]!;
    const agreement = history[111]!;
    expect(baseline.hash).toBe("e853bd5e5b0763f5e4cd9a6e75037e89f7742a0d75d3f2639571ddc87c4b8c40");
    expect(agreement.folderMillis).toBe(1798688902302);
    expect(readFileSync("docs/schedule-agreement-release.md", "utf8")).toContain(agreement.hash);
    await db.exec(`
      alter default privileges in schema public grant select,insert on tables to sandbox_exec;
      alter default privileges in schema public grant select,usage on sequences to sandbox_exec;
      alter default privileges in schema public grant all on tables to anon,authenticated,service_role;
      alter default privileges in schema public grant all on sequences to anon,authenticated,service_role;
      alter default privileges in schema public grant execute on functions to anon,authenticated,service_role;
      create sequence unrelated_provider_sequence;
      create table unrelated_provider_table(id int);
    `);
    await db.exec(
      "create schema drizzle; create table drizzle.__drizzle_migrations(id serial primary key, hash text not null, created_at bigint)",
    );
    await db.query("insert into drizzle.__drizzle_migrations(hash,created_at) values ($1,$2)", [
      baseline.hash,
      baseline.folderMillis,
    ]);
    await db.exec(hostedPrivileges);
    expect(
      await scalar(
        "select pg_has_role('supabase_storage_admin','service_role','SET') and not exists (select from pg_auth_members where member='supabase_storage_admin'::regrole and roleid='service_role'::regrole) v",
      ),
    ).toBe(true);
    const driver = drizzle(db);
    const dialect = new PgDialect();
    await dialect.migrate(history, driver._.session, config);
    await dialect.migrate(history, driver._.session, config);
    expect(await count("drizzle.__drizzle_migrations")).toBe(history.length - 110);
    const management = history[managementEntry.idx]!;
    expect(management.folderMillis).toBeGreaterThan(history[managementEntry.idx - 1]!.folderMillis);
    expect(readFileSync("docs/schedule-agreement-release.md", "utf8")).toContain(management.hash);
    expect(
      await scalar("select hash v from drizzle.__drizzle_migrations where created_at=$1", [
        management.folderMillis,
      ]),
    ).toBe(management.hash);
    // 0113 automatically enrolls the first eligible parent. Explicitly pause
    // this household before exercising the original disabled/rollback checks.
    expect(await count("schedule_agreement_households")).toBe(1);
    expect((await db.query("delete from schedule_agreement_households where family_id=$1 returning family_id", [scope.familyId])).rows).toEqual([{family_id:scope.familyId}]);
    expect(await count("schedule_agreement_households")).toBe(0);
    expect(
      await scalar(
        "select has_sequence_privilege('sandbox_exec','unrelated_provider_sequence','USAGE') v",
      ),
    ).toBe(true);
    expect(
      await scalar(
        "select has_function_privilege('service_role','check_schedule_agreement(uuid,date,uuid,jsonb)','EXECUTE') v",
      ),
    ).toBe(false);
    expect(
      await scalar("select hash v from drizzle.__drizzle_migrations where created_at=$1", [
        agreement.folderMillis,
      ]),
    ).toBe(agreement.hash);
    expect(
      await scalar(
        "select has_table_privilege('sandbox_exec','unrelated_provider_table','SELECT') v",
      ),
    ).toBe(true);
    expect(
      await scalar(
        "select has_function_privilege('sandbox_exec','append_schedule_agreement(uuid,integer,jsonb,jsonb)','EXECUTE') v",
      ),
    ).toBe(false);
    expect(
      await scalar(
        "select has_function_privilege('service_role','append_schedule_agreement(uuid,integer,jsonb,jsonb)','EXECUTE') v",
      ),
    ).toBe(true);
    expect(
      await scalar(
        "select has_table_privilege('service_role','schedule_agreement_log','UPDATE,INSERT,DELETE') v",
      ),
    ).toBe(false);
    expect(
      await scalar(
        "select push and not email v from ofc_timesheet_private.timesheet_notification_preferences",
      ),
    ).toBe(true);
    expect(
      await scalar(
        "select has_table_privilege('sandbox_exec','schedule_agreement_households','SELECT,INSERT') v",
      ),
    ).toBe(false);
    await expect(append(owner, 0, req, s)).rejects.toThrow("disabled");
    const other = uuid();
    await db.query("insert into families(id) values ($1)", [other]);
    const enable = (id: string) =>
      db.query("insert into schedule_agreement_households values ($1)", [id]);
    await enable(other);
    await expect(append(owner, 0, req, s)).rejects.toThrow("disabled");
    expect(
      await scalar(
        "select has_table_privilege('authenticated','schedule_agreement_households','INSERT') v",
      ),
    ).toBe(false);
    await enable(scope.familyId);
    await agree();
    const lease = await store.claim();
    await db.query("delete from schedule_agreement_households where family_id=$1", [
      scope.familyId,
    ]);
    await expect(store.finish(lease.token!, true)).rejects.toThrow("disabled");
    await expect(store.claim()).rejects.toThrow("disabled");
    expect(await count("babysitter_schedule_publish_runs")).toBe(0);
    await enable(scope.familyId);
    await db.exec(
      "update schedule_agreement_publications set available_at=now()-interval '1 second'",
    );
    expect(await publishFinalAgreement(scope, store)).toBe("published");
    const mail = (
      await db.query<{ id: string; lease: string }>("select * from claim_schedule_emails()")
    ).rows[0]!;
    await db.query("delete from schedule_agreement_households where family_id=$1", [
      scope.familyId,
    ]);
    expect(await scalar("select schedule_email_live($1,$2) v", [mail.id, mail.lease])).toBe(false);
    expect(await count("schedule_private.current_notices")).toBe(0);
    expect(await count("babysitter_schedule_publish_runs")).toBe(1);
    expect(await store.status()).toBe("published");
  } finally {
    await db.close();
  }
});

it("uses static ACL statements and rolls back unknown grants and SET ROLE access", async () => {
  const sql = readFileSync("drizzle/migrations/0111_schedule_agreements.sql", "utf8");
  expect(sql.replace(/GRANT EXECUTE ON/gi, "")).not.toMatch(/\bEXECUTE\b(?!')/i);
  const { db, scalar } = await fixture(false);
  try {
    for (const [setup, message] of [
      [
        "create role unexpected bypassrls; alter default privileges grant select on tables to unexpected",
        "Unexpected agreement object grant",
      ],
      [
        "create role unexpected; alter default privileges grant execute on functions to unexpected",
        "Unexpected agreement object grant",
      ],
      [
        "grant service_role to authenticated with inherit false, set true",
        "Unexpected effective agreement access",
      ],
    ] as const) {
      await expect(
        db.transaction(async (tx) => {
          await tx.exec(setup);
          await tx.exec(sql);
        }),
      ).rejects.toThrow(message);
      expect(
        await scalar(
          "select to_regclass('public.schedule_agreement_log') is null and to_regnamespace('schedule_private') is null v",
        ),
      ).toBe(true);
    }
  } finally {
    await db.close();
  }
});

const journal = JSON.parse(readFileSync("drizzle/migrations/meta/_journal.json", "utf8")) as {
  entries: { tag: string; idx: number }[];
};
const managementEntry = journal.entries.find((e) => e.tag.endsWith("_schedule_management"))!;
const managementSql = readFileSync(`drizzle/migrations/${managementEntry.tag}.sql`, "utf8");
const managerQuery = "select public.schedule_management($1,$2,$3::jsonb) v";
const indexQuery = "select public.schedule_month_index($1,$2,$3) v";
const addEditor = "insert into family_users values(gen_random_uuid(),$1,$2,'editor',null)";
it("serializes two proposal IDs for a month, fences stale cancellation and permits only a fresh replacement", async () => {
  const { db, append, req, s, scalar, count } = await fixture();
  try {
    const other = uuid();
    const next = { ...s, agreementId: other };
    const competing = command({ ...propose, agreementId: other });
    const results = await Promise.allSettled([
      append(owner, 0, req, s),
      append(owner, 0, competing, next),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const id = await scalar<string>("select agreement_id v from schedule_private.months");
    const cancel = { action: "cancel", month, agreementId: id, seq: 1, version: 1 };
    const manage = (user: string, change: object) =>
      scalar(managerQuery, [scope.familyId, user, JSON.stringify(change)]);
    await expect(manage(a.userId, cancel)).rejects.toThrow();
    await expect(manage(owner.userId, { ...cancel, seq: 2 })).rejects.toThrow();
    await manage(owner.userId, cancel);
    expect(await count("schedule_private.current_notices")).toBe(0);
    expect(await count("schedule_agreement_log")).toBe(2);
    expect(await scalar(indexQuery, [scope.familyId, a.userId, true])).toEqual([]);
    const fresh = uuid();
    expect(await scalar("select revision v from babysitter_schedule_drafts")).toBe(4);
    await append(owner, 0, command({ ...propose, agreementId: fresh, draftRevision: 4 }), {
      ...s,
      agreementId: fresh,
      draftRevision: 4,
    });
    expect(await scalar(indexQuery, [scope.familyId, b.userId, true])).toMatchObject([
      { agreementId: fresh, needsResponse: true },
    ]);
    expect(await count("schedule_agreement_log")).toBe(3);
  } finally {
    await db.close();
  }
});

it("requires selection with two parents, forwards outstanding approval to an editor and denies stale owners", async () => {
  const { db, scalar, append, req, s, count } = await fixture();
  const editor = { userId: uuid(), memberId: null };
  const manage = (user: string, change?: object) =>
    scalar(managerQuery, [scope.familyId, user, change ? JSON.stringify(change) : null]);
  const assign = { action: "assign", manager: owner.userId, expected: null };
  try {
    expect(await manage(owner.userId)).toMatchObject({ manager: owner.userId, canManage: true });
    await db.query(addEditor, [scope.familyId, editor.userId]);
    expect(await manage(owner.userId)).toMatchObject({ manager: null, canManage: false });
    await expect(append(owner, 0, req, s)).rejects.toThrow();
    await expect(manage(editor.userId, assign)).rejects.toThrow();
    await expect(manage(owner.userId, { ...assign, manager: a.userId })).rejects.toThrow();
    await manage(owner.userId, assign);
    await append(owner, 0, req, s);
    const revised = await act(s, a, counter);
    await append(a, 1, command(counter), revised);
    const handoff = { action: "assign", manager: editor.userId, expected: owner.userId };
    await manage(owner.userId, handoff);
    await expect(manage(owner.userId, handoff)).rejects.toThrow();
    expect(await scalar(indexQuery, [scope.familyId, owner.userId, false])).toMatchObject([
      { needsResponse: false },
    ]);
    expect(await scalar(indexQuery, [scope.familyId, editor.userId, false])).toMatchObject([
      { needsResponse: true, version: 2 },
    ]);
    expect(await scalar(indexQuery, [scope.familyId, uuid(), false])).toEqual([]);
    expect(await scalar("select recipient v from schedule_private.current_notices")).toBe(
      editor.userId,
    );
    const snap = await scalar<State>(
      "select state v from schedule_agreement_log order by seq desc limit 1",
    );
    expect(snap).toEqual({ ...revised, ownerId: editor.userId });
    const accept2 = { ...accept, version: 2 };
    const accepted = await act(snap, editor, accept2);
    await expect(append(owner, 3, command(accept2), accepted)).rejects.toThrow();
    await append(editor, 3, command(accept2), accepted);
    expect(await count("schedule_private.current_notices")).toBe(1);
    expect(await scalar("select recipient v from schedule_private.current_notices")).toBe(b.userId);
    expect(
      await scalar(
        "select has_function_privilege('authenticated','schedule_management(uuid,uuid,jsonb)','EXECUTE') v",
      ),
    ).toBe(false);
  } finally {
    await db.close();
  }
});

it("fences publication leases during handoff, retains one finalized month and all approvals", async () => {
  const { db, scalar, store, agree, count, append, s } = await fixture();
  try {
    await agree();
    const lease = await store.claim();
    const editor = uuid();
    await db.query(addEditor, [scope.familyId, editor]);
    const manage = (data: object) =>
      scalar(managerQuery, [scope.familyId, owner.userId, JSON.stringify(data)]);
    await manage({ action: "assign", manager: editor, expected: owner.userId });
    expect(await store.finish(lease.token!, true)).toBe("agreed");
    expect(await publishFinalAgreement(scope, store)).toBe("published");
    expect(await count("babysitter_schedule_publish_runs")).toBe(1);
    expect(await scalar(indexQuery, [scope.familyId, a.userId, true])).toMatchObject([
      { status: "published", needsResponse: false },
    ]);
    await expect(manage({ ...scope, action: "cancel", version: 1, seq: 4 })).rejects.toThrow();
    const id = uuid();
    await expect(
      append({ userId: editor, memberId: null }, 0, command({ ...propose, agreementId: id }), {
        ...s,
        ownerId: editor,
        agreementId: id,
      }),
    ).rejects.toThrow();
    expect(await count("schedule_private.months")).toBe(1);
  } finally {
    await db.close();
  }
});

it("upgrades a pilot month with a published schedule and a later pending duplicate without losing either log", async () => {
  const { db, agree, store, scalar, count, s } = await fixture(false);
  try {
    await db.exec(
      "BEGIN;" +
        readFileSync("drizzle/migrations/0111_schedule_agreements.sql", "utf8") +
        "COMMIT;",
    );
    await db.query("insert into schedule_agreement_households values ($1)", [scope.familyId]);
    await agree();
    expect(await publishFinalAgreement(scope, store)).toBe("published");
    const duplicate = { ...s, agreementId: uuid(), draftRevision: s.draftRevision + 1 };
    await db.query(
      "insert into schedule_agreement_log values ($1,$2,$3,1,$4,gen_random_uuid(),'{}',$5,now()+interval '1 day')",
      [
        scope.familyId,
        month + "-01",
        duplicate.agreementId,
        owner.userId,
        JSON.stringify(duplicate),
      ],
    );
    await db.query("select schedule_private.sync_notices($1,false)", [JSON.stringify(duplicate)]);
    await db.exec("BEGIN;" + managementSql + "COMMIT;");
    expect(await count("schedule_agreement_log")).toBe(4);
    expect(await scalar(indexQuery, [scope.familyId, a.userId, true])).toMatchObject([
      { agreementId: scope.agreementId, status: "published", needsResponse: false },
    ]);
    expect(
      await scalar(
        "select count(*)::int v from schedule_private.notices where active and agreement_id=$1",
        [duplicate.agreementId],
      ),
    ).toBe(0);
  } finally {
    await db.close();
  }
});

// Mirror the two independent infrastructure paths observed in the isolated
// preview. The migration must leave these existing memberships untouched.
const hostedPrivileges = `
  create role supabase_etl_admin;
  create role supabase_read_only_user;
  grant pg_read_all_data to supabase_etl_admin, supabase_read_only_user;
  create role supabase_storage_admin noinherit;
  create role supabase_realtime_admin noinherit;
  create role authenticator noinherit;
  grant service_role to authenticator, supabase_realtime_admin with inherit false, set true;
  grant authenticator to supabase_storage_admin with inherit false, set true;
`;

it("accepts only the observed hosted read and SET paths and denies application escalation", async () => {
  const { db, scalar } = await fixture(false);
  try {
    await db.transaction((tx) =>
      tx.exec(readFileSync("drizzle/migrations/0111_schedule_agreements.sql", "utf8")),
    );
    await db.exec(hostedPrivileges);
    const memberships = () =>
      scalar("select jsonb_agg(to_jsonb(m) order by m.oid) v from pg_auth_members m");
    const before = await memberships();
    for (const name of ["supabase_etl_admin", "supabase_read_only_user"]) {
      expect(
        await scalar("select has_schema_privilege($1::name,'schedule_private','usage') v", [name]),
      ).toBe(true);
    }
    for (const name of ["supabase_storage_admin", "supabase_realtime_admin"]) {
      expect(
        await scalar(
          "select pg_has_role($1::name,'service_role','SET') and not pg_has_role($1::name,'service_role','USAGE') v",
          [name],
        ),
      ).toBe(true);
    }
    const marker = "DO $acl$";
    expect(managementSql).toContain(marker);
    for (const grant of [
      "grant supabase_read_only_user to anon with inherit true, set false",
      "grant supabase_storage_admin to authenticated with inherit false, set true",
      "grant pg_read_all_data to service_role",
      "grant pg_write_all_data to supabase_etl_admin with inherit true, set false",
      "grant create on schema schedule_private to supabase_read_only_user",
      "grant service_role to supabase_realtime_admin with inherit true, set true",
      "grant service_role to supabase_etl_admin",
      "grant usage on schema schedule_private to public",
      "grant execute on function public.schedule_management(uuid,uuid,jsonb) to public",
      "grant execute on function public.schedule_month_index(uuid,uuid,boolean) to supabase_storage_admin",
      "grant select on schedule_private.managers to authenticated",
      "revoke execute on function public.schedule_month_index(uuid,uuid,boolean) from service_role",
    ]) {
      await expect(
        db.transaction((tx) => tx.exec(managementSql.replace(marker, grant + ";\n" + marker))),
        grant,
      ).rejects.toThrow("Unexpected schedule management access");
      expect(await scalar("select to_regclass('schedule_private.months') is null v")).toBe(true);
    }
    await db.transaction((tx) => tx.exec(managementSql));
    expect(await memberships()).toEqual(before);
    await db.query("insert into schedule_agreement_households values ($1)", [scope.familyId]);
    for (const role of [
      "anon",
      "authenticated",
      "supabase_storage_admin",
      "supabase_read_only_user",
    ]) {
      await expect(
        db.transaction(async (tx) => {
          await tx.exec(`set local role ${role}`);
          await tx.query(managerQuery, [scope.familyId, owner.userId, null]);
        }),
      ).rejects.toThrow("permission denied for function schedule_management");
    }
    await db.transaction(async (tx) => {
      await tx.exec("set local role service_role");
      const result = await tx.query(managerQuery, [scope.familyId, owner.userId, null]);
      expect(result.rows).toMatchObject([{ v: { manager: owner.userId, canManage: true } }]);
    });
    await expect(
      db.transaction(async (tx) => {
        await tx.exec("set local role service_role");
        await tx.query(managerQuery, [uuid(), owner.userId, null]);
      }),
    ).rejects.toThrow("Schedule agreements disabled");

    for (const name of [
      "anon",
      "authenticated",
      "service_role",
      "supabase_etl_admin",
      "supabase_read_only_user",
      "supabase_storage_admin",
      "supabase_realtime_admin",
    ]) {
      expect(
        await scalar("select has_table_privilege($1::name,'schedule_private.months','SELECT') v", [
          name,
        ]),
      ).toBe(["supabase_etl_admin", "supabase_read_only_user"].includes(name));
      expect(
        await scalar(
          "select has_table_privilege($1::name,'schedule_private.managers','INSERT,UPDATE,DELETE') v",
          [name],
        ),
      ).toBe(false);
      for (const fn of [
        "schedule_management(uuid,uuid,jsonb)",
        "schedule_month_index(uuid,uuid,boolean)",
      ]) {
        expect(
          await scalar("select has_function_privilege($1::name,$2::text,'EXECUTE') v", [name, fn]),
        ).toBe(name === "service_role");
      }
    }
  } finally {
    await db.close();
  }
});

it("isolates management RPCs from provider defaults and fails closed on private grants or role escalation", async () => {
  const { db, scalar } = await fixture(false);
  try {
    await db.transaction((tx) =>
      tx.exec(readFileSync("drizzle/migrations/0111_schedule_agreements.sql", "utf8")),
    );
    await db.exec(`
     create role provider_runner bypassrls;
     create role authenticator noinherit;
     grant service_role to authenticator;
     alter default privileges in schema public grant execute on functions to provider_runner;
     create function public.provider_probe() returns int language sql as 'select 1';
   `);
    for (const grant of [
      "alter default privileges in schema schedule_private grant execute on functions to provider_runner",
      "alter default privileges in schema schedule_private grant select on tables to provider_runner",
      "grant usage on schema schedule_private to provider_runner",
      "grant service_role to provider_runner with inherit false, set true",
      "grant service_role to authenticated with inherit true, set false",
    ]) {
      await expect(
        db.transaction(async (tx) => {
          await tx.exec(grant);
          await tx.exec(managementSql);
        }),
      ).rejects.toThrow("Unexpected schedule management access");
      expect(await scalar("select to_regclass('schedule_private.months') is null v")).toBe(true);
    }
    await db.transaction((tx) => tx.exec(managementSql));
    for (const role of [
      "anon",
      "authenticated",
      "provider_runner",
      "authenticator",
      "service_role",
    ]) {
      for (const fn of [
        "schedule_management(uuid,uuid,jsonb)",
        "schedule_month_index(uuid,uuid,boolean)",
      ]) {
        expect(
          await scalar("select has_function_privilege($1::name,$2::text,'EXECUTE') v", [role, fn]),
        ).toBe(role === "service_role");
      }
      expect(
        await scalar("select has_schema_privilege($1::name,'schedule_private','USAGE,CREATE') v", [
          role,
        ]),
      ).toBe(false);
    }
    expect(
      await scalar(
        "select has_function_privilege('provider_runner','provider_probe()','EXECUTE') v",
      ),
    ).toBe(true);
  } finally {
    await db.close();
  }
});

it("selects the last completed January publication, retains both histories and blocks a third agreement", async () => {
  const { db, scalar, s, count } = await fixture(false);
  try {
    await db.transaction((tx) =>
      tx.exec(readFileSync("drizzle/migrations/0111_schedule_agreements.sql", "utf8")),
    );
    const family = scope.familyId;
    await db.query("insert into schedule_agreement_households values ($1)", [family]);
    const first = uuid(),
      last = uuid();
    // Proposal order deliberately differs from publication order.
    for (const [id, revision, opened, completed] of [
      [first, 3, 4, 6],
      [last, 4, 1, 8],
    ] as const) {
      const run = uuid();
      const snap = {
        ...s,
        month: "2027-01",
        agreementId: id,
        draftRevision: revision,
        version: 3,
        status: "agreed",
        accepted: [a.memberId, b.memberId],
      };
      await db.query(
        `insert into schedule_agreement_log
       select $1,'2027-01-01',$2,n,$3,gen_random_uuid(),'{}',
       $4::jsonb || jsonb_build_object('version',least(n,3),'status',case when n=4 then 'agreed' else 'awaiting_caregivers' end),
       '2026-12-01'::timestamptz+make_interval(days=>$5,hours=>n) from generate_series(1,4) n`,
        [family, id, owner.userId, JSON.stringify(snap), opened],
      );
      await db.query(
        `insert into babysitter_schedule_publish_runs values
       ($1,$2,$3,'2027-01-01',$4,'applied',$5,'2026-12-01'::timestamptz+make_interval(days=>$6))`,
        [run, family, s.draftId, revision, owner.userId, completed],
      );
      await db.query(
        `insert into schedule_agreement_publications(family_id,month,agreement_id,seq,status,run_id)
       values ($1,'2027-01-01',$2,4,'published',$3)`,
        [family, id, run],
      );
      await db.query("select schedule_private.sync_notices($1,true)", [JSON.stringify(snap)]);
    }
    await db.query(
      `insert into events (family_id,calendar_source_id,title,start_at,end_at)
     select $1,$2,'Babysitter',d+interval '9 hours',d+interval '15 hours'
     from generate_series('2027-01-01'::date,'2027-01-31'::date,interval '1 day') d
     where extract(isodow from d)<=3`,
      [family, source],
    );
    await db.exec(`insert into timesheets values(gen_random_uuid(),'approved');
     insert into timesheet_entries(family_id,timesheet_id,event_id,work_date,paid_hours)
     select e.family_id,t.id,e.id,e.start_at::date,6 from timesheets t cross join events e where e.title='Babysitter'`);
    const snapshot = () =>
      Promise.all(
        [
          "schedule_agreement_log",
          "schedule_agreement_publications",
          "babysitter_schedule_publish_runs",
          "events",
          "timesheets",
          "timesheet_entries",
          "timesheet_reconcile_jobs",
        ].map((t) => scalar(`select jsonb_agg(to_jsonb(r) order by to_jsonb(r)) v from ${t} r`)),
      );
    const before = await snapshot();
    await db.transaction((tx) => tx.exec(managementSql));
    for (const actor of [owner, a, b]) {
      expect(await scalar(indexQuery, [family, actor.userId, !!actor.memberId])).toMatchObject([
        {
          month: "2027-01",
          agreementId: last,
          status: "published",
          version: 3,
          needsResponse: false,
        },
      ]);
    }
    expect(await count("schedule_agreement_log")).toBe(8);
    expect(await count("timesheet_entries")).toBe(12);
    expect(
      await scalar(
        "select array_agg(distinct agreement_id) v from schedule_private.notices where active",
      ),
    ).toEqual([last]);
    expect(await count("schedule_private.notices")).toBe(6);
    await expect(
      db.query(
        `insert into schedule_agreement_log values ($1,'2027-01-01',$2,1,$3,gen_random_uuid(),'{}',$4,now())`,
        [
          family,
          uuid(),
          owner.userId,
          JSON.stringify({ ...s, month: "2027-01", draftRevision: 5 }),
        ],
      ),
    ).rejects.toThrow("months_pkey");
    expect(await snapshot()).toEqual(before);
  } finally {
    await db.close();
  }
});
