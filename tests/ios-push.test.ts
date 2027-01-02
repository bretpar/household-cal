import { readFileSync, existsSync } from "node:fs";
import { generateKeyPairSync, verify, createHash, randomUUID, randomBytes, webcrypto } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, beforeEach, describe, expect, it, vi, afterEach } from "vitest";

import * as http2 from "@/lib/ios-push-http2.server";
import * as scope from "@/lib/ios-push-sandbox.server";
import { postPushFetch } from "@/lib/ios-push-fetch.server";
import { IOS_PUSH_TOPIC, iosPushPayload, registerIosPushInput, revokeIosPushInput } from "@/lib/ios-push";
import {
  refreshReviewPushes, PushError, apnsProviderToken, decryptPushToken, deliverPendingIosPushes, interpretApnsResponse, iosPushConfig, maintainIosPush,
  pushTimesheetEvent, registerIosPushDevice, registrationEnvironmentFor, resetApnsProviderTokenCache, revokeIosPushDevice, type PushDeps,
} from "@/lib/ios-push.server";

vi.mock("@/lib/schedule-agreement-gate", () => ({ scheduleAgreementsEnabled: true }));
// iOS push backend: tracked SQL run in an isolated in-memory database, APNs mocked.
const migrationSql = readFileSync(new URL("../drizzle/migrations/0104_ios_push_phase2.sql", import.meta.url), "utf8");
const candidate = "0105_ios_push_private.sql";
const tracked = new URL("../drizzle/migrations/" + candidate, import.meta.url);
const privateSql = readFileSync(existsSync(tracked) ? tracked : new URL("../drizzle/unapplied/" + candidate, import.meta.url), "utf8");
const fixtureSql = readFileSync(new URL("./fixtures/ios-push-schema.sql", import.meta.url), "utf8");
const SET_RETURNING = new Set(["claim_ios_push_deliveries", "claim_ios_push_sandbox"]);

let pg: PGlite;
let p8 = "";
let rpcCalls: string[] = [];

/** Just enough of the Supabase client surface for the push module, backed by PGlite. */
function makeDb() {
  const from = (table: string) => {
    const filters: [string, unknown][] = [];
    let columns = "*";
    const run = async () => {
      const where = filters.map(([c], i) => `${c} = $${i + 1}`).join(" and ");
      try {
        const res = await pg.query(`select ${columns.replace(/\b(submitted_at|reviewed_at)\b/g, "to_jsonb($1)#>>'{}' as $1")} from ${table}${where ? ` where ${where}` : ""}`, filters.map(f => f[1]));
        return { data: res.rows as any[], error: null };
      } catch (e) {
        return { data: null, error: { message: (e as Error).message } };
      }
    };
    const q: any = {
      select: (c: string) => { columns = c; return q; },
      eq: (c: string, v: unknown) => { filters.push([c, v]); return q; },
      maybeSingle: async () => { const r = await run(); return r.error ? r : { data: r.data![0] ?? null, error: null }; },
      then: (ok: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => run().then(ok, bad),
    };
    return q;
  };
  const rpc = async (fn: string, args: unknown) => {
    rpcCalls.push(fn);
    if (!args || typeof args !== "object") throw new Error("Expected named RPC arguments");
    const keys = Object.keys(args);
    try {
      const res = await pg.transaction(async tx => {
        await tx.exec("set local role service_role");
        return tx.query<Record<string, unknown>>(`select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(", ")}) as out`, Object.values(args));
      });
      return { data: SET_RETURNING.has(fn) ? res.rows.map(r => r["out"]) : res.rows[0]?.["out"] ?? null, error: null };
    } catch (e) {
      return { data: null, error: { message: (e as Error).message } };
    }
  };
  return { from, rpc };
}

const one = async <T = any>(sql: string, params: unknown[] = []) => (await pg.query<T>(sql, params)).rows[0]!;
const token = () => randomBytes(32).toString("hex");
const ENC = randomBytes(32).toString("base64"), MAC = randomBytes(32).toString("base64");
const enabledEnv = (over: Record<string, string | undefined> = {}) => ({
  IOS_PUSH_REGISTRATION_MODE: "live", IOS_PUSH_REGISTRATION_ENABLED: "true", IOS_PUSH_ENABLED: "true", APNS_TEAM_ID: "TEAM123456", APNS_KEY_ID: "KEY1234567", APNS_PRIVATE_KEY_P8: p8, APNS_ENVIRONMENT: "sandbox",
  PUSH_TOKEN_ENCRYPTION_KEY: ENC, PUSH_TOKEN_HMAC_KEY: MAC, ...over,
});

const productionPair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const liveEnv = (over: Record<string, string | undefined> = {}) => enabledEnv({
  APNS_ENVIRONMENT: "production", APNS_TRANSPORT: "cloudflare-fetch",
  APNS_PRODUCTION_KEY_ID: "LIVE123456",
  APNS_PRODUCTION_PRIVATE_KEY_P8: productionPair.privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  IOS_PUSH_SANDBOX_QA_ENABLED: "false", IOS_PUSH_TESTFLIGHT_QA_ENABLED: "false", ...over,
});

type Sent = { url: string; headers: Record<string, string>; body: string };
function apns(responses: Array<{ status: number; body?: unknown; apnsId?: string } | "throw">) {
  const sent: Sent[] = [];
  const fetch: NonNullable<PushDeps["fetch"]> = async (url, init) => {
    sent.push({ url, headers: init.headers, body: init.body });
    const next = responses.length > 1 ? responses.shift()! : responses[0]!;
    if (next === "throw") throw new Error("network down");
    return { status: next.status, headers: { get: (n: string) => (n === "apns-id" ? next.apnsId ?? "ABCDEF12-0000-4000-8000-000000000001" : null) }, text: async () => JSON.stringify(next.body ?? {}) };
  };
  return { sent, fetch };
}
const deps = (over: Partial<PushDeps> = {}): PushDeps => ({ db: makeDb(), env: enabledEnv(), sleep: async () => {}, random: () => 0, ...over });

async function user(opts: { session?: boolean } = {}) {
  const id = randomUUID(), session = randomUUID();
  await pg.query("insert into auth.users(id) values ($1)", [id]);
  if (opts.session !== false) await pg.query("insert into auth.sessions(id,user_id) values ($1,$2)", [session, id]);
  return { userId: id, sessionId: session };
}
async function household() {
  const family = randomUUID(), member = randomUUID(), sheet = randomUUID();
  const owner = await user(), caregiver = await user();
  await pg.query("insert into families(id) values ($1)", [family]);
  await pg.query("insert into timesheet_settings(family_id) values ($1)", [family]);
  await pg.query("insert into family_members(id,family_id) values ($1,$2)", [member, family]);
  await pg.query("insert into family_users(family_id,user_id,role) values ($1,$2,'owner')", [family, owner.userId]);
  await pg.query("insert into family_users(family_id,user_id,role,family_member_id) values ($1,$2,'viewer',$3)", [family, caregiver.userId, member]);
  await pg.query("insert into babysitter_access_profiles select id, family_id from family_users where user_id=$1", [caregiver.userId]);
  await pg.query("insert into timesheets(id,family_id,family_member_id,status,submitted_at) values ($1,$2,$3,'submitted',now())", [sheet, family, member]);
  return { family, member, sheet, owner, caregiver };
}
type H = Awaited<ReturnType<typeof household>>;
const reg = (who: { userId: string; sessionId: string }, familyId: string | null, over: { bindingId?: string; token?: string; environment?: "sandbox" | "production" } = {}, d = deps()) =>
  registerIosPushDevice(who, { bindingId: over.bindingId ?? randomUUID(), environment: over.environment ?? "sandbox", token: over.token ?? token(), familyId }, d);
const device = (binding: string) => one<{ user_id: string; revision: string; revoked_at: string | null; token_ciphertext: string | null; token_hmac: string | null; last_error_code: string | null; family_id: string | null }>(
  "select user_id, revision::text, revoked_at::text, token_ciphertext, token_hmac, last_error_code, family_id from ios_push_devices where binding_id=$1", [binding]);
const outbox = async (binding: string) => (await pg.query<{ id: string; status: string; error_code: string | null; attempt_count: number; apns_id: string | null }>(
  "select id, status, error_code, attempt_count, apns_id from push_notification_outbox where binding_id=$1 order by created_at", [binding])).rows;
const code = async (p: Promise<unknown>) => p.then(() => "ok", e => (e instanceof PushError ? e.code : `other:${(e as Error).message}`));
const submittedEvent = async (h: H) => {
  const t = await one<{ submitted_at: string }>("select to_jsonb(submitted_at)#>>'{}' as submitted_at from timesheets where id=$1", [h.sheet]);
  return { kind: "submitted" as const, versionKey: `${h.sheet}:${t.submitted_at}`, timesheet: { id: h.sheet, family_id: h.family, family_member_id: h.member } };
};

beforeAll(async () => {
  pg = new PGlite();
  await pg.exec(fixtureSql);
  // Mirror current public defaults in the disposable database only.
  await pg.exec(`create role sandbox_exec bypassrls;
    alter role service_role bypassrls;
    alter default privileges in schema public grant select, insert on tables to sandbox_exec;`);
  await pg.exec(migrationSql);
  await pg.transaction(tx => tx.exec(privateSql));
  await pg.exec(`create schema if not exists auth;
    create function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;
    alter table public.family_users add unique (family_id,user_id);`);
  await pg.exec(readFileSync(new URL("../drizzle/migrations/0109_timesheet_notification_preferences.sql", import.meta.url), "utf8"));
  const prefs = "0110_timesheet_notification_preferences_private.sql";
  const trackedPrefs = new URL("../drizzle/migrations/" + prefs, import.meta.url);
  await pg.transaction(tx => tx.exec(readFileSync(existsSync(trackedPrefs) ? trackedPrefs :
    new URL("../drizzle/unapplied/" + prefs, import.meta.url), "utf8")));
  await pg.exec("set search_path = ofc_push_private, public");
  const pair = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const der = Buffer.from(await webcrypto.subtle.exportKey("pkcs8", pair.privateKey)).toString("base64");
  p8 = `-----BEGIN PRIVATE KEY-----\n${der.match(/.{1,64}/g)!.join("\n")}\n-----END PRIVATE KEY-----`;
}, 120_000);
beforeEach(() => { rpcCalls = []; resetApnsProviderTokenCache(); });

describe("request contract", () => {
  it("accepts only the documented fields and shapes", () => {
    const ok = { bindingId: randomUUID(), environment: "sandbox", token: "ab12", familyId: null };
    expect(registerIosPushInput.safeParse(ok).success).toBe(true);
    for (const bad of [
      { ...ok, userId: randomUUID() }, { ...ok, topic: "x" }, { ...ok, url: "https://x" }, { ...ok, bindingId: ok.bindingId.toUpperCase() },
      { ...ok, environment: "development" }, { ...ok, token: "" }, { ...ok, token: "abc" }, { ...ok, token: "AB12" }, { ...ok, token: "zz" },
      { ...ok, token: "ab".repeat(1025) }, { ...ok, familyId: "caregiver:123" }, { ...ok, familyId: undefined },
    ]) expect(registerIosPushInput.safeParse(bad).success).toBe(false);
    expect(revokeIosPushInput.safeParse({ bindingId: ok.bindingId }).success).toBe(true);
    expect(revokeIosPushInput.safeParse({ bindingId: ok.bindingId, userId: "x" }).success).toBe(false);
  });

  it("server functions use the verified-account guard and take identity only from the token", () => {
    const src = readFileSync(new URL("../src/lib/ios-push.functions.ts", import.meta.url), "utf8");
    expect(src.match(/\.middleware\(\[requireVerifiedAccount\]\)/g)).toHaveLength(6);
    expect(src).toContain("userId: context.userId");
    expect(src).toContain("registrationEnvironmentFor(context.userId)");
    expect(src).not.toContain("IOS_PUSH_QA_USER_IDS");
    expect(src).not.toMatch(/data\.(userId|user_id|sessionId|topic)/);
    const start = readFileSync(new URL("../src/start.ts", import.meta.url), "utf8");
    expect(start).toContain("functionMiddleware: [attachSupabaseAuth, deletingAccountGuard, trustedSessionGuard]");
  });

  it("uses exactly the approved payload", () => {
    const b = randomUUID();
    expect(iosPushPayload(b)).toEqual({ aps: { alert: { title: "Our Family Calendar", body: "You have a timesheet update." }, sound: "default" }, ofc: { intent: "timesheets", bindingId: b } });
    expect(IOS_PUSH_TOPIC).toBe("com.ourfamilycalendar.app");
  });
});

describe("disabled delivery and missing configuration", () => {
  it("is off unless the flag is exactly true and every credential is valid", () => {
    expect(iosPushConfig({})).toBeNull();
    expect(iosPushConfig(enabledEnv({ IOS_PUSH_ENABLED: "false" }))).toBeNull();
    expect(iosPushConfig(enabledEnv({ IOS_PUSH_ENABLED: "TRUE" }))).toBeNull();
    for (const k of ["APNS_TEAM_ID", "APNS_KEY_ID", "APNS_PRIVATE_KEY_P8", "APNS_ENVIRONMENT", "PUSH_TOKEN_ENCRYPTION_KEY", "PUSH_TOKEN_HMAC_KEY"]) {
      expect(iosPushConfig(enabledEnv({ [k]: undefined }))).toBeNull();
    }
    expect(iosPushConfig(enabledEnv({ APNS_ENVIRONMENT: "development" }))).toBeNull();
    expect(iosPushConfig(enabledEnv({ PUSH_TOKEN_ENCRYPTION_KEY: Buffer.from("short").toString("base64") }))).toBeNull();
    expect(iosPushConfig(enabledEnv())).not.toBeNull();
  });

  it("stores no token, queues nothing and calls nothing while off", async () => {
    const h = await household();
    const off = deps({ env: enabledEnv({ IOS_PUSH_REGISTRATION_ENABLED: "false", IOS_PUSH_ENABLED: "false" }), fetch: apns([{ status: 200 }]).fetch });
    expect(await code(reg(h.owner, h.family, {}, off))).toBe("retryable");
    expect(await pushTimesheetEvent(await submittedEvent(h), off)).toBe(0);
    expect(await deliverPendingIosPushes(off)).toEqual({ sent: 0, failed: 0 });
    await maintainIosPush(off);
    expect(rpcCalls).toEqual([]);
    expect((await one<{ n: number }>("select count(*)::int as n from ios_push_devices where user_id=$1", [h.owner.userId])).n).toBe(0);
  });
});

describe("registration", () => {
  it("rejects revoked sessions, strangers, ineligible members and foreign scopes", async () => {
    const h = await household(), other = await household();
    expect(await code(reg(await user({ session: false }), null))).toBe("forbidden");
    const signedOut = await user({ session: false });
    await pg.query("insert into caregiver_workspaces(user_id) values ($1)", [signedOut.userId]);
    expect(await code(reg(signedOut, null))).toBe("unauthenticated");
    expect(await code(reg({ userId: h.owner.userId, sessionId: "not-a-session" }, h.family))).toBe("unauthenticated");
    expect(await code(reg(h.owner, other.family))).toBe("forbidden");
    expect(await code(reg(h.caregiver, other.family))).toBe("forbidden");
    expect(await code(reg(h.owner, null))).toBe("forbidden"); // no private caregiver workspace
    const partner = await user();
    await pg.query("insert into family_users(family_id,user_id,role) values ($1,$2,'editor')", [h.family, partner.userId]);
    expect(await code(reg(partner, h.family))).toBe("forbidden");
    await pg.query("update family_members set timesheets_enabled=false where id=$1", [h.member]);
    expect(await code(reg(h.caregiver, h.family))).toBe("forbidden");
    await pg.query("update families set timesheets_enabled=false where id=$1", [h.family]);
    expect(await code(reg(h.owner, h.family))).toBe("forbidden");
  });

  it("encrypts the token, is idempotent, supports several devices and rotates by revision", async () => {
    const h = await household();
    const bindingId = randomUUID(), t1 = token();
    expect(await reg(h.owner, h.family, { bindingId, token: t1 })).toEqual({ bindingId, revision: 1 });
    const first = await device(bindingId);
    expect(first.token_ciphertext).not.toContain(t1);
    expect(first.token_hmac).not.toContain(t1);
    expect(await decryptPushToken(first.token_ciphertext!, iosPushConfig(enabledEnv())!.encryptionKey)).toBe(t1);
    expect(await reg(h.owner, h.family, { bindingId, token: t1 })).toEqual({ bindingId, revision: 1 });
    expect((await device(bindingId)).token_ciphertext).toBe(first.token_ciphertext);

    const second = randomUUID();
    expect(await reg(h.owner, h.family, { bindingId: second })).toEqual({ bindingId: second, revision: 1 });
    expect((await one<{ n: number }>("select count(*)::int as n from ios_push_devices where user_id=$1 and revoked_at is null", [h.owner.userId])).n).toBe(2);

    const t2 = token();
    expect(await reg(h.owner, h.family, { bindingId, token: t2 })).toEqual({ bindingId, revision: 2 });
    const rotated = await device(bindingId);
    expect(rotated.token_hmac).not.toBe(first.token_hmac);
    expect(await decryptPushToken(rotated.token_ciphertext!, iosPushConfig(enabledEnv())!.encryptionKey)).toBe(t2);
  });

  it("never moves a binding or a token to another account", async () => {
    const a = await household(), b = await household();
    const bindingId = randomUUID(), shared = token();
    await reg(a.owner, a.family, { bindingId, token: shared });
    const db = makeDb();
    const event = await submittedEvent(a);
    const queued = await db.rpc("enqueue_ios_push", {
      _family: a.family, _kind: event.kind, _version_key: event.versionKey, _recipient: a.owner.userId, _timesheet: a.sheet,
    });
    expect(queued.data).toBe(1);
    const snapshot = () => one(`select to_jsonb(d) as device, public.ios_push_device_deliverable(ROW(d.*)::public.ios_push_devices) as eligible,
      (select jsonb_agg(to_jsonb(o)) from push_notification_outbox o where o.binding_id=d.binding_id) as queue
      from ios_push_devices d where d.binding_id=$1`, [bindingId]);
    const before = await snapshot();
    expect(before.eligible).toBe(true);
    expect(before.queue[0].status).toBe("pending");
    const rejectedBinding = randomUUID();
    expect(await code(reg(b.owner, b.family, { bindingId }))).toBe("conflict");
    expect(await code(reg(b.owner, b.family, { bindingId: rejectedBinding, token: shared }))).toBe("conflict");
    expect(await device(rejectedBinding)).toBeUndefined();
    expect(await snapshot()).toEqual(before);
    const renewed = await reg(a.owner, a.family, { bindingId, token: shared });
    expect(renewed).toEqual({ bindingId, revision: 1 });
    expect(await snapshot()).toMatchObject({ eligible: true, queue: before.queue });
    // Another session of the same account needs its own opt-in; the environment is fixed per binding.
    const session2 = randomUUID();
    await pg.query("insert into auth.sessions(id,user_id) values ($1,$2)", [session2, a.owner.userId]);
    expect(await code(reg({ userId: a.owner.userId, sessionId: session2 }, a.family, { bindingId, token: shared }))).toBe("conflict");
    expect(await code(reg(a.owner, a.family, { bindingId, token: shared, environment: "production" }))).toBe("conflict");
    // The same account re-opting in with the same device replaces its own older binding.
    const fresh = randomUUID();
    await reg({ userId: a.owner.userId, sessionId: session2 }, a.family, { bindingId: fresh, token: shared });
    expect((await device(bindingId)).revoked_at).not.toBeNull();
    expect((await device(fresh)).revoked_at).toBeNull();
  });

  it("caps registrations per session", async () => {
    const h = await household();
    for (let i = 0; i < 10; i += 1) await reg(h.owner, h.family);
    expect(await code(reg(h.owner, h.family))).toBe("retryable");
  });
});

describe("revocation", () => {
  it("is idempotent, deletes the token and can never be undone or reused", async () => {
    const h = await household();
    const bindingId = randomUUID(), t = token();
    await reg(h.owner, h.family, { bindingId, token: t });
    expect(await revokeIosPushDevice(h.owner, bindingId, deps())).toEqual({ ok: true });
    expect(await revokeIosPushDevice(h.owner, bindingId, deps())).toEqual({ ok: true });
    const d = await device(bindingId);
    expect(d.revoked_at).not.toBeNull();
    expect(d.token_ciphertext).toBeNull();
    expect(d.token_hmac).toBeNull();
    expect(await code(reg(h.owner, h.family, { bindingId, token: t }))).toBe("conflict"); // delayed request
    // Works with delivery off, and a revoke that arrives first blocks the late registration.
    const early = randomUUID();
    await revokeIosPushDevice(h.owner, early, deps({ env: {} }));
    expect(await code(reg(h.owner, h.family, { bindingId: early }))).toBe("conflict");
  });

  it("leaves another account's or session's binding untouched", async () => {
    const a = await household(), b = await household();
    const bindingId = randomUUID();
    await reg(a.owner, a.family, { bindingId });
    await revokeIosPushDevice(b.owner, bindingId, deps());
    const session2 = randomUUID();
    await pg.query("insert into auth.sessions(id,user_id) values ($1,$2)", [session2, a.owner.userId]);
    await revokeIosPushDevice({ userId: a.owner.userId, sessionId: session2 }, bindingId, deps());
    expect((await device(bindingId)).revoked_at).toBeNull();
  });
});

describe("timesheet delivery", () => {
  it("sends once per device to authorized owners only, with the required APNs request", async () => {
    const h = await household(), other = await household();
    const b1 = randomUUID(), b2 = randomUUID(), t1 = token(), cg = randomUUID(), foreign = randomUUID();
    await reg(h.owner, h.family, { bindingId: b1, token: t1 });
    await reg(h.owner, h.family, { bindingId: b2 });
    await reg(h.caregiver, h.family, { bindingId: cg });
    await reg(other.owner, other.family, { bindingId: foreign });
    const mock = apns([{ status: 200 }]);
    const d = deps({ fetch: mock.fetch, now: () => 1_800_000_000_000 });
    const event = await submittedEvent(h);
    expect(await pushTimesheetEvent(event, d)).toBe(2);
    expect(await pushTimesheetEvent(event, d)).toBe(0); // duplicate trigger
    expect(mock.sent).toHaveLength(2);
    const first = mock.sent.find(s => s.url.endsWith(t1))!;
    expect(first.url).toBe(`https://api.sandbox.push.apple.com/3/device/${t1}`);
    expect(first.headers).toMatchObject({ "apns-topic": "com.ourfamilycalendar.app", "apns-push-type": "alert", "apns-priority": "10" });
    expect(first.headers["authorization"]).toMatch(/^bearer [\w-]+\.[\w-]+\.[\w-]+$/);
    expect(Number(first.headers["apns-expiration"])).toBeGreaterThan(0);
    expect(JSON.parse(first.body)).toEqual(iosPushPayload(b1));
    expect((await outbox(b1))[0]).toMatchObject({ status: "sent", attempt_count: 1 });
    expect(await outbox(cg)).toHaveLength(0);
    expect(await outbox(foreign)).toHaveLength(0);
  });

  it("reaches the assigned caregiver for a review and rechecks the timesheet before sending", async () => {
    const h = await household();
    const cg = randomUUID(), own = randomUUID();
    await reg(h.caregiver, h.family, { bindingId: cg });
    await reg(h.owner, h.family, { bindingId: own });
    await pg.query("update timesheets set status='approved', reviewed_at=now() where id=$1", [h.sheet]);
    const t = await one<{ reviewed_at: string }>("select to_jsonb(reviewed_at)#>>'{}' as reviewed_at from timesheets where id=$1", [h.sheet]);
    const mock = apns([{ status: 200 }]);
    const event = { kind: "approved" as const, versionKey: `${h.sheet}:${t.reviewed_at}`, timesheet: { id: h.sheet, family_id: h.family, family_member_id: h.member } };
    expect(await pushTimesheetEvent(event, deps({ fetch: mock.fetch }))).toBe(1);
    expect(await outbox(own)).toHaveLength(0);
    expect((await outbox(cg))[0]!.status).toBe("sent");
    // The owner's own saved Push opt-out is never queued; an earlier household email switch alone does not stop Push.
    await pg.query("update timesheet_settings set notify_owner_submit=false where family_id=$1", [h.family]);
    await pg.query("insert into ofc_timesheet_private.timesheet_notification_preferences(family_id, user_id, event, email, push) values ($1, $2, 'submitted', true, false)", [h.family, h.owner.userId]);
    await pg.query("update timesheets set status='submitted', reviewed_at=null where id=$1", [h.sheet]);
    expect(await pushTimesheetEvent(await submittedEvent(h), deps({ fetch: mock.fetch }))).toBe(0);
    expect(mock.sent).toHaveLength(1);
    await pg.query("delete from ofc_timesheet_private.timesheet_notification_preferences where family_id=$1 and user_id=$2", [h.family, h.owner.userId]);
    expect(await pushTimesheetEvent(await submittedEvent(h), deps({ fetch: mock.fetch }))).toBe(1);
    expect(mock.sent).toHaveLength(2);
  });

  it("deduplicates private (no household) scopes the same way", async () => {
    const me = await user();
    await pg.query("insert into caregiver_workspaces(user_id) values ($1)", [me.userId]);
    const bindingId = randomUUID();
    await reg(me, null, { bindingId });
    const enqueue = () => makeDb().rpc("enqueue_ios_push", { _family: null, _kind: "ready", _version_key: "v1", _recipient: me.userId, _timesheet: null });
    expect((await enqueue()).data).toBe(1);
    expect((await enqueue()).data).toBe(0);
    expect(await outbox(bindingId)).toHaveLength(1);
    // A household notification never reaches a privately scoped device.
    const h = await household();
    await pg.query("insert into family_users(family_id,user_id,role) values ($1,$2,'owner')", [h.family, me.userId]);
    expect((await makeDb().rpc("enqueue_ios_push", { _family: h.family, _kind: "submitted", _version_key: "v2", _recipient: me.userId, _timesheet: h.sheet })).data).toBe(0);
  });

  it("stops after sign-out elsewhere, access loss, account deletion or an expired lease", async () => {
    const mock = apns([{ status: 200 }]);
    for (const breakIt of [
      (h: H) => pg.query("delete from auth.sessions where id=$1", [h.owner.sessionId]),
      (h: H) => pg.query("delete from family_users where family_id=$1 and user_id=$2", [h.family, h.owner.userId]),
      (h: H) => pg.query("insert into deleting_accounts(user_id) values ($1)", [h.owner.userId]),
      (h: H) => pg.query("update ios_push_devices set last_seen_at = now() - interval '31 days' where user_id=$1", [h.owner.userId]),
    ]) {
      const h = await household();
      const bindingId = randomUUID();
      await reg(h.owner, h.family, { bindingId });
      const queued = await makeDb().rpc("enqueue_ios_push", { _family: h.family, _kind: "submitted", _version_key: "queued-before", _recipient: h.owner.userId, _timesheet: h.sheet });
      expect(queued.data).toBe(1);
      await breakIt(h);
      expect(await pushTimesheetEvent(await submittedEvent(h), deps({ fetch: mock.fetch }))).toBe(0);
      await deliverPendingIosPushes(deps({ fetch: mock.fetch }));
      expect((await outbox(bindingId))[0]).toMatchObject({ status: "cancelled", error_code: "stale_binding" });
      await maintainIosPush(deps({ fetch: mock.fetch }));
      const d = await device(bindingId);
      expect(d.revoked_at).not.toBeNull();
      expect(d.token_ciphertext).toBeNull();
    }
    expect(mock.sent).toHaveLength(0);
  });

  it("renewing the lease keeps a device deliverable", async () => {
    const h = await household();
    const bindingId = randomUUID(), t = token();
    await reg(h.owner, h.family, { bindingId, token: t });
    await pg.query("update ios_push_devices set last_seen_at = now() - interval '29 days' where binding_id=$1", [bindingId]);
    await reg(h.owner, h.family, { bindingId, token: t });
    await maintainIosPush(deps({ fetch: apns([{ status: 200 }]).fetch }));
    expect((await device(bindingId)).revoked_at).toBeNull();
  });

  it("never sends to the other APNs environment", async () => {
    const h = await household();
    const bindingId = randomUUID();
    await reg(h.owner, h.family, { bindingId, environment: "production" }, deps({ env: liveEnv() }));
    const mock = apns([{ status: 200 }]);
    await pushTimesheetEvent(await submittedEvent(h), deps({ fetch: mock.fetch }));
    expect(mock.sent).toHaveLength(0);
    expect((await outbox(bindingId))[0]).toMatchObject({ status: "failed", error_code: "environment_mismatch" });
    expect((await device(bindingId)).revoked_at).toBeNull();
  });
});

describe("delivery errors", () => {
  it("classifies APNs responses without exposing details", () => {
    expect(interpretApnsResponse(200, "abc-123", "")).toEqual({ outcome: "sent", apnsId: "abc-123" });
    expect(interpretApnsResponse(400, null, '{"reason":"BadDeviceToken"}').outcome).toBe("invalid_token");
    expect(interpretApnsResponse(400, null, '{"reason":"DeviceTokenNotForTopic"}').outcome).toBe("invalid_token");
    expect(interpretApnsResponse(410, null, '{"reason":"Unregistered","timestamp":1800000000000}')).toEqual({ outcome: "unregistered", code: "Unregistered", invalidatedAt: new Date(1_800_000_000_000).toISOString() });
    expect(interpretApnsResponse(429, null, "{}").outcome).toBe("retry");
    expect(interpretApnsResponse(503, null, "not json").outcome).toBe("retry");
    expect(interpretApnsResponse(403, null, '{"reason":"InvalidProviderToken"}')).toEqual({ outcome: "failed", code: "config_InvalidProviderToken" });
    expect(interpretApnsResponse(400, null, '{"reason":"secret=abc 123"}')).toEqual({ outcome: "failed", code: "config_Unknown" });
  });

  it("retries 429, 5xx and network failures a bounded number of times", async () => {
    const h = await household();
    const bindingId = randomUUID();
    await reg(h.owner, h.family, { bindingId });
    const recover = apns([{ status: 503 }, "throw", { status: 200 }]);
    await pushTimesheetEvent(await submittedEvent(h), deps({ fetch: recover.fetch, now: () => Date.now() - 60_000 }));
    expect(recover.sent).toHaveLength(3);
    expect((await outbox(bindingId))[0]).toMatchObject({ status: "sent", attempt_count: 3 });

    const h2 = await household();
    const b2 = randomUUID();
    await reg(h2.owner, h2.family, { bindingId: b2 });
    const down = apns([{ status: 429 }]);
    await pushTimesheetEvent(await submittedEvent(h2), deps({ fetch: down.fetch, now: () => Date.now() - 60_000 }));
    expect(down.sent).toHaveLength(3);
    expect((await outbox(b2))[0]).toMatchObject({ status: "failed", error_code: "http_429", attempt_count: 3 });
    expect((await device(b2)).revoked_at).toBeNull();
  });

  it("retires a token Apple rejects, but only when it is still the token that was sent", async () => {
    for (const response of [{ status: 400, body: { reason: "BadDeviceToken" } }, { status: 410, body: { reason: "Unregistered", timestamp: Date.now() + 60_000 } }]) {
      const h = await household();
      const bindingId = randomUUID();
      await reg(h.owner, h.family, { bindingId });
      await pushTimesheetEvent(await submittedEvent(h), deps({ fetch: apns([response]).fetch }));
      const d = await device(bindingId);
      expect(d.revoked_at).not.toBeNull();
      expect(d.last_error_code).toBe(response.body.reason);
    }
    // 410 dated before this registration: the newer token stays.
    const h = await household();
    const bindingId = randomUUID();
    await reg(h.owner, h.family, { bindingId });
    await pushTimesheetEvent(await submittedEvent(h), deps({ fetch: apns([{ status: 410, body: { reason: "Unregistered", timestamp: Date.now() - 86_400_000 } }]).fetch }));
    expect((await device(bindingId)).revoked_at).toBeNull();
    expect((await outbox(bindingId))[0]!.status).toBe("failed");
  });

  it("a stale failure or expired claim cannot touch a newer registration", async () => {
    const h = await household();
    const bindingId = randomUUID();
    await reg(h.owner, h.family, { bindingId });
    const db = makeDb();
    await db.rpc("enqueue_ios_push", { _family: h.family, _kind: "submitted", _version_key: "stale-1", _recipient: h.owner.userId, _timesheet: h.sheet });
    const claim = ((await db.rpc("claim_ios_push_deliveries", { _limit: 10, _lease_seconds: 60 })).data as any[]).find(c => c.binding_id === bindingId);
    await reg(h.owner, h.family, { bindingId, token: token() }); // token rotates while the send is in flight
    const late = await db.rpc("complete_ios_push_delivery", { _id: claim.id, _lease: claim.lease_token, _outcome: "invalid_token", _apns_id: null, _error_code: "BadDeviceToken", _retry_at: null, _invalidated_at: null });
    expect(late.data).toBe("stale");
    expect(await device(bindingId)).toMatchObject({ revision: "2", revoked_at: null });

    await db.rpc("enqueue_ios_push", { _family: h.family, _kind: "submitted", _version_key: "stale-2", _recipient: h.owner.userId, _timesheet: h.sheet });
    const second = ((await db.rpc("claim_ios_push_deliveries", { _limit: 10, _lease_seconds: 60 })).data as any[]).find(c => c.binding_id === bindingId);
    expect((await db.rpc("complete_ios_push_delivery", { _id: second.id, _lease: randomUUID(), _outcome: "invalid_token", _apns_id: null, _error_code: "BadDeviceToken", _retry_at: null, _invalidated_at: null })).data).toBe("stale");
    await pg.query("update push_notification_outbox set lease_expires_at = now() - interval '1 second' where id=$1", [second.id]);
    expect((await db.rpc("complete_ios_push_delivery", { _id: second.id, _lease: second.lease_token, _outcome: "invalid_token", _apns_id: null, _error_code: "BadDeviceToken", _retry_at: null, _invalidated_at: null })).data).toBe("stale");
    expect((await device(bindingId)).revoked_at).toBeNull();
    // An expired lease is reclaimed once; an expired notification is never sent.
    const again = ((await db.rpc("claim_ios_push_deliveries", { _limit: 10, _lease_seconds: 60 })).data as any[]).find(c => c.id === second.id);
    expect(again.attempt_count).toBe(2);
    await pg.query("update push_notification_outbox set expires_at = now() - interval '1 second', lease_expires_at = now() - interval '1 second' where id=$1", [second.id]);
    expect(((await db.rpc("claim_ios_push_deliveries", { _limit: 10, _lease_seconds: 60 })).data as any[]).some(c => c.id === second.id)).toBe(false);
    expect((await one<{ status: string }>("select status from push_notification_outbox where id=$1", [second.id])).status).toBe("expired");
  });
});

describe("provider token and isolation", () => {
  it("signs an ES256 provider token and reuses it for 30 minutes", async () => {
    const config = iosPushConfig(enabledEnv())!;
    const t0 = 1_800_000_000_000;
    const first = await apnsProviderToken(config, t0);
    const [head, body] = first.split(".").slice(0, 2).map(p => JSON.parse(Buffer.from(p!, "base64url").toString()));
    expect(head).toEqual({ alg: "ES256", kid: "KEY1234567" });
    expect(body).toEqual({ iss: "TEAM123456", iat: t0 / 1000 });
    expect(await apnsProviderToken(config, t0 + 29 * 60_000)).toBe(first);
    expect(await apnsProviderToken(config, t0 + 31 * 60_000)).not.toBe(first);
  });

  it("keeps both tables and every function away from app users", () => {
    expect(migrationSql).toContain("REVOKE ALL ON public.ios_push_devices FROM PUBLIC, anon, authenticated;");
    expect(migrationSql).toContain("REVOKE ALL ON public.push_notification_outbox FROM PUBLIC, anon, authenticated;");
    const created = [...migrationSql.matchAll(/CREATE FUNCTION public\.(\w+)/g)].map(m => m[1]!);
    expect(created.length).toBe(9);
    for (const fn of created) {
      expect(migrationSql).toMatch(new RegExp(`REVOKE ALL ON FUNCTION public\\.${fn}\\(.*\\) FROM PUBLIC, anon, authenticated;`));
      expect(migrationSql).not.toMatch(new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${fn}\\(.*\\) TO .*(anon|authenticated)`));
    }
    expect(migrationSql.match(/ENABLE ROW LEVEL SECURITY/g)).toHaveLength(2);
  });

  it("tracks the reviewed SQL once and keeps the backend independent of native files", () => {
    const journal = JSON.parse(readFileSync(new URL("../drizzle/migrations/meta/_journal.json", import.meta.url), "utf8"));
    const matches = journal.entries.filter((entry: { tag: string }) => entry.tag.endsWith("_ios_push_phase2"));
    expect(matches).toEqual([expect.objectContaining({ idx: 104, tag: "0104_ios_push_phase2", when: 1798235456496 })]);
    expect(createHash("sha256").update(migrationSql).digest("hex")).toBe("843d5e69ebee89200161abdc0f99b71176fe022de8b1aad15bf155456842b08b");
    expect(existsSync(new URL("../drizzle/unapplied/ios_push_phase2.sql", import.meta.url))).toBe(false);
    expect(existsSync(new URL("../src/lib/native-push.ts", import.meta.url))).toBe(true);
    for (const f of ["ios-push.ts", "ios-push.server.ts", "ios-push.functions.ts", "timesheet-notify.server.ts"]) {
      expect(readFileSync(new URL(`../src/lib/${f}`, import.meta.url), "utf8")).not.toContain("native-push");
    }
  });

  it("leaves the email claim path in place next to each push trigger", () => {
    const src = readFileSync(new URL("../src/lib/timesheet-notify.server.ts", import.meta.url), "utf8");
    expect(src.match(/await claimAndSend\(/g)).toHaveLength(5);
    expect(src).toContain('admin.from("timesheet_notifications").insert({ ...row, status: "claimed" })');
    // Scheduled pushes follow the recipient's own choice, never an earlier email or the email opt-in.
    expect(src).not.toContain("optedIn");
    expect(src).toContain("push: pushOn && pref.push");
    expect(src.match(/pushFor\("(submitted|ready|reminder)"|pushFor\(event/g)).toHaveLength(4);
  });
});

describe("integrated registration and worker gates", () => {
  it("registers without provider credentials and performs upkeep without claims or sends", async () => {
    const h = await household(), bindingId = randomUUID();
    const mock = apns([{ status: 200 }]);
    const env = { APNS_ENVIRONMENT: "sandbox", IOS_PUSH_REGISTRATION_ENABLED: "true",
      IOS_PUSH_REGISTRATION_MODE: "qa", IOS_PUSH_QA_USER_IDS: h.owner.userId,
      PUSH_TOKEN_ENCRYPTION_KEY: ENC, PUSH_TOKEN_HMAC_KEY: MAC };
    const qa = deps({ env, fetch: mock.fetch });
    expect(await code(reg(h.owner, h.family, { bindingId }, qa))).toBe("ok");
    expect(await pushTimesheetEvent(await submittedEvent(h), qa)).toBe(0);
    await maintainIosPush(qa);
    expect(rpcCalls).toEqual(["register_ios_push_device", "retire_undeliverable_ios_push_devices"]);
    expect(mock.sent).toHaveLength(0);
    expect(await outbox(bindingId)).toHaveLength(0);
    await revokeIosPushDevice(h.owner, bindingId, deps({ env: {} }));
    expect((await device(bindingId)).token_ciphertext).toBeNull();
  });

  it("restricts preflight and direct registration to verified QA users, without restricting revocation", async () => {
    const h = await household(), other = await household();
    const env = enabledEnv({ IOS_PUSH_REGISTRATION_MODE: "qa", IOS_PUSH_ENABLED: "false",
      IOS_PUSH_QA_USER_IDS: `${h.owner.userId}, ${h.caregiver.userId.toUpperCase()}` });
    const qa = deps({ env });
    expect(registrationEnvironmentFor(other.owner.userId, env)).toBeNull();
    expect(await code(reg(other.owner, other.family, {}, qa))).toBe("forbidden");
    expect(rpcCalls).toEqual([]);
    for (const caller of [h.owner, h.caregiver]) {
      expect(registrationEnvironmentFor(caller.userId, env)).toBe("sandbox");
      const { bindingId } = await reg(caller, h.family, {}, qa);
      const removed = deps({ env: { ...env, IOS_PUSH_QA_USER_IDS: other.owner.userId } });
      expect(await code(reg(caller, h.family, { bindingId }, removed))).toBe("forbidden");
      expect(await revokeIosPushDevice(caller, bindingId, removed)).toEqual({ ok: true });
      expect((await device(bindingId)).token_ciphertext).toBeNull();
    }
  });

  it("rejects missing, empty, mixed-invalid and unsupported QA configuration before database access", async () => {
    const h = await household(), id = h.owner.userId;
    const invalid = [
      ...[undefined, "", " ", "QA", "all", "live"].map(mode =>
        enabledEnv({ IOS_PUSH_REGISTRATION_MODE: mode, IOS_PUSH_QA_USER_IDS: id })),
      ...[undefined, "", " ", "*", "bad", id + ",", "," + id, id + ", , " + id, id + ",invalid",
        id + ",00000000-0000-0000-0000-000000000000"].map(ids =>
        enabledEnv({ IOS_PUSH_REGISTRATION_MODE: "qa", IOS_PUSH_QA_USER_IDS: ids })),
      enabledEnv({ IOS_PUSH_REGISTRATION_MODE: undefined }),
      enabledEnv({ IOS_PUSH_REGISTRATION_MODE: "live", IOS_PUSH_ENABLED: "false" }),
      enabledEnv({ IOS_PUSH_REGISTRATION_MODE: "qa", IOS_PUSH_QA_USER_IDS: id, IOS_PUSH_REGISTRATION_ENABLED: undefined }),
    ];
    for (const env of invalid) {
      expect(registrationEnvironmentFor(id, env)).toBeNull();
      expect(iosPushConfig(env)).toBeNull();
      expect(await code(reg(h.owner, h.family, {}, deps({ env })))).toBe("retryable");
    }
    expect(rpcCalls).toEqual([]);
  });

  it("never enqueues, claims or sends in QA even with delivery enabled, usable credentials and pending work", async () => {
    const h = await household(), mock = apns([{ status: 200 }]);
    const env = enabledEnv({ IOS_PUSH_REGISTRATION_MODE: "qa", IOS_PUSH_QA_USER_IDS: h.owner.userId });
    const qa = deps({ env, fetch: mock.fetch });
    expect(iosPushConfig(env)).toBeNull();
    const { bindingId } = await reg(h.owner, h.family, {}, qa);
    const event = await submittedEvent(h);
    expect(await pushTimesheetEvent(event, qa)).toBe(0);
    expect(await outbox(bindingId)).toHaveLength(0);
    expect(rpcCalls).toEqual(["register_ios_push_device"]);
    // Seed an existing pending row directly in the isolated fixture.
    await makeDb().rpc("enqueue_ios_push", { _family: h.family, _kind: event.kind,
      _version_key: event.versionKey, _recipient: h.owner.userId, _timesheet: h.sheet });
    expect(await deliverPendingIosPushes(qa)).toEqual({ sent: 0, failed: 0 });
    await maintainIosPush(qa);
    expect(rpcCalls).not.toContain("claim_ios_push_deliveries");
    expect((await outbox(bindingId))[0]).toMatchObject({ status: "pending", attempt_count: 0 });
    expect(mock.sent).toHaveLength(0);
    await revokeIosPushDevice(h.owner, bindingId, qa);
  });

  it("fails closed on either an absent gate, invalid key separation or mismatched environment", async () => {
    const h = await household();
    for (const env of [enabledEnv({ IOS_PUSH_REGISTRATION_ENABLED: undefined }),
      enabledEnv({ IOS_PUSH_REGISTRATION_ENABLED: "TRUE" }), enabledEnv({ PUSH_TOKEN_HMAC_KEY: ENC })]) {
      expect(iosPushConfig(env)).toBeNull();
      expect(await code(reg(h.owner, h.family, {}, deps({ env })))).toBe("retryable");
    }
    expect(await code(reg(h.owner, h.family, { environment: "production" }))).toBe("conflict");
    expect(rpcCalls).toEqual([]);
  });

  it("requires an active viewer profile and retires on profile loss or Auth expiry", async () => {
    const h = await household();
    const cg = await reg(h.caregiver, h.family), owner = await reg(h.owner, h.family);
    await pg.query("update family_users set role='editor' where user_id=$1", [h.caregiver.userId]);
    expect(await code(reg(h.caregiver, h.family))).toBe("forbidden");
    await pg.query("update family_users set role='viewer' where user_id=$1", [h.caregiver.userId]);
    await pg.query("update babysitter_access_profiles set family_id=$1 where family_user_id in (select id from family_users where user_id=$2)", [randomUUID(), h.caregiver.userId]);
    expect(await code(reg(h.caregiver, h.family))).toBe("forbidden");
    await pg.query("delete from babysitter_access_profiles where family_user_id in (select id from family_users where user_id=$1)", [h.caregiver.userId]);
    expect(await code(reg(h.caregiver, h.family))).toBe("forbidden");
    await pg.query("update auth.sessions set not_after=now() where id=$1", [h.owner.sessionId]);
    await maintainIosPush(deps({ env: enabledEnv({ IOS_PUSH_ENABLED: "false",
      IOS_PUSH_REGISTRATION_MODE: "qa", IOS_PUSH_QA_USER_IDS: [h.owner.userId, h.caregiver.userId].join(",") }) }));
    for (const { bindingId } of [cg, owner]) expect((await device(bindingId)).revoked_at).not.toBeNull();
  });

  it("invalidates an outstanding lease on a household move, including a move back with the same token", async () => {
    const h = await household(), other = await household(), db = makeDb();
    const options = { bindingId: randomUUID(), token: token() };
    await pg.query("insert into family_users(family_id,user_id,role) values ($1,$2,'owner')", [other.family, h.owner.userId]);
    await reg(h.owner, h.family, options);
    await db.rpc("enqueue_ios_push", { _family: h.family, _kind: "submitted", _version_key: "test", _recipient: h.owner.userId, _timesheet: h.sheet });
    const claim = ((await db.rpc("claim_ios_push_deliveries", { _limit: 100, _lease_seconds: 60 })).data as any[]).find(c => c.binding_id === options.bindingId);
    const check = async () => (await db.rpc("ios_push_lease_live", { _id: claim.id, _lease: claim.lease_token })).data;
    expect(await check()).toBe(true);
    await reg(h.owner, other.family, options);
    expect((await reg(h.owner, h.family, options)).revision).toBe(3);
    expect(await check()).toBe(false);
  });

  it("refuses dispatch if the session disappears after claiming", async () => {
    const h = await household(), db = makeDb(), mock = apns([{ status: 200 }]);
    await reg(h.owner, h.family);
    const original = db.rpc;
    db.rpc = async (fn, args) => {
      if (fn === "ios_push_lease_live") await pg.query("delete from auth.sessions where id=$1", [h.owner.sessionId]);
      return original(fn, args);
    };
    expect(await pushTimesheetEvent(await submittedEvent(h), deps({ db, fetch: mock.fetch }))).toBe(1);
    expect(mock.sent).toHaveLength(0);
  });

  it("checks actual table and RPC grants in the isolated schema", async () => {
    for (const role of ["anon", "authenticated", "sandbox_exec"]) {
      expect((await one(`select count(*)::int as n from pg_proc where pronamespace='public'::regnamespace and proname like '%ios_push%' and has_function_privilege($1::name, oid, 'EXECUTE')`, [role])).n).toBe(0);
      for (const table of ["ios_push_devices", "push_notification_outbox"]) {
        expect((await one("select has_table_privilege($1::name, $2::text, 'SELECT, INSERT, UPDATE, DELETE') as allowed", [role, table])).allowed).toBe(false);
      }
    }
  });
});

describe("private push storage", () => {
  const audit = readFileSync(new URL("../docs/ios-push-private-check.sql", import.meta.url), "utf8");
  const denied = ["anon", "authenticated", "sandbox_exec"];
  const tables = ["ios_push_devices", "push_notification_outbox"];

  it("keeps the public signature without exposing storage and checks effective privileges", async () => {
    expect(privateSql).not.toMatch(/sandbox_exec/i);
    expect(await one(`select count(*)::int as n from pg_class where relnamespace='public'::regnamespace
      and relname in ('ios_push_devices','push_notification_outbox') and relkind <> 'c'`)).toEqual({ n: 0 });
    expect(await one(`select count(*)::int as n from pg_class where relnamespace='ofc_push_private'::regnamespace
      and relkind='r' and relrowsecurity`)).toEqual({ n: 2 });
    expect((await pg.query(audit)).rows).toEqual([
      ...denied.map(rolname => ({ rolname, usage: false, can_create: false, readable: 0, writable: 0, crud: 0, rpc: 0 })),
      { rolname: "service_role", usage: true, can_create: false, readable: 2, writable: 2, crud: 2, rpc: 9 },
    ]);
    for (const role of [...denied, "service_role"]) {
      for (const table of tables) {
        for (const sql of [`select * from ofc_push_private.${table} limit 0`,
          `insert into ofc_push_private.${table} (binding_id) select gen_random_uuid() where false`]) {
          const result = pg.transaction(async tx => {
            await tx.exec(`set local role ${role}`);
            await tx.exec(sql);
          });
          if (role === "service_role") await result;
          else await expect(result).rejects.toMatchObject({ code: "42501" });
        }
      }
    }
  });

  it("detects inherited and assumable column grants even without schema usage", async () => {
    await pg.transaction(async tx => {
      await tx.exec(`create role indirect;
        grant select(binding_id), insert(binding_id) on ofc_push_private.ios_push_devices to indirect;
        grant indirect to anon with inherit true, set false;
        grant indirect to authenticated with inherit false, set true;`);
      expect((await tx.query(audit)).rows.slice(0, 2)).toMatchObject([
        { rolname: "anon", readable: 1, writable: 1 },
        { rolname: "authenticated", readable: 1, writable: 1 },
      ]);
      await tx.rollback();
    });
  });

  it("rolls back on nonempty storage, unexpected dependencies or new default grants", async () => {
    const isolated = new PGlite();
    try {
      await isolated.exec(fixtureSql);
      await isolated.exec(migrationSql);
      for (const [setup, message] of [
        [`insert into auth.users values (gen_random_uuid());
          insert into public.ios_push_devices(binding_id,user_id,session_id,revoked_at)
          select gen_random_uuid(),id,gen_random_uuid(),now() from auth.users`, /must both be empty/],
        ["create view public.dependent as select binding_id from public.ios_push_devices", /depend on it/],
        ["create role extra_reader; alter default privileges grant select on tables to extra_reader", /Unexpected APNs privileges/],
      ] as const) {
        await expect(isolated.transaction(async tx => {
          await tx.exec(setup);
          await tx.exec(privateSql);
        })).rejects.toThrow(message);
        expect((await isolated.query(`select to_regnamespace('ofc_push_private') is null
          and to_regclass('public.ios_push_devices') is not null
          and to_regclass('public.push_notification_outbox') is not null
          and to_regprocedure('public.ios_push_device_deliverable(public.ios_push_devices)') is not null as intact`)).rows)
          .toEqual([{ intact: true }]);
      }
    } finally {
      await isolated.close();
    }
  });
});

const sandboxEnv = (h: H, ownerBinding: string, caregiverBinding?: string) => enabledEnv({
  IOS_PUSH_REGISTRATION_MODE: "sandbox_qa", IOS_PUSH_ENABLED: "false", IOS_PUSH_SANDBOX_QA_ENABLED: "true",
  APNS_TRANSPORT: "cloudflare-fetch", IOS_PUSH_QA_HOUSEHOLD_IDS: h.family,
  IOS_PUSH_QA_USER_IDS: [h.owner.userId, h.caregiver.userId].join(","),
  IOS_PUSH_QA_BINDINGS: [h.owner.userId + ":" + ownerBinding + ":1",
    ...(caregiverBinding ? [h.caregiver.userId + ":" + caregiverBinding + ":1"] : [])].join(","),
});

describe("Cloudflare fetch transport", () => {
  let h: H;
  const bindingId = randomUUID();
  const env = (over: Record<string, string | undefined> = {}) => ({ ...sandboxEnv(h, bindingId), ...over });
  const sql = readFileSync(new URL("../drizzle/migrations/0106_0106_ios_push_sandbox.sql", import.meta.url), "utf8");
  beforeAll(async () => {
    h = await household();
    await pg.exec(`alter table auth.users add column email_confirmed_at timestamptz default now(),
      add column is_anonymous boolean default false, add column deleted_at timestamptz, add column banned_until timestamptz;`);
    // The deployed tuple is private. Replace only its pin in this in-memory fixture.
    const pin = createHash("sha256").update([h.family, h.owner.userId, h.caregiver.userId].join(":")).digest("hex");
    const testFlightSql = readFileSync(new URL("../drizzle/migrations/0107_ios_push_testflight.sql", import.meta.url), "utf8");
    await pg.transaction(tx => tx.exec(sql.replace(/'[0-9a-f]{64}'/, "'" + pin + "'")));
    await pg.transaction(tx => tx.exec(testFlightSql.replace(/'[0-9a-f]{64}'/, "'" + pin + "'")));
  });
  beforeEach(async () => {
    await pg.exec("truncate ofc_push_private.ios_push_devices cascade");
    await pg.query("update timesheets set status='submitted', reviewed_at=null where id=$1", [h.sheet]);
  });
  const url = "https://api.sandbox.push.apple.com/3/device/aabb";
  const init = { headers: { "content-type": "application/json" }, body: "{}" };
  beforeEach(() => {
    vi.spyOn(http2, "supportsPushHttp2").mockReturnValue(false);
    vi.spyOn(http2, "postPushHttp2").mockRejectedValue(new Error("unexpected fallback"));
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("unexpected request")));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  describe("live production", () => {
    it("signs with the dedicated key and sends once to an opted-in owner via production fetch", async () => {
      const family = await household(), d = deps({ env: liveEnv() });
      const event = await submittedEvent(family);
      expect(registrationEnvironmentFor(family.owner.userId, d.env)).toBe("production");
      expect(await pushTimesheetEvent(event, d)).toBe(0);
      await reg(family.owner, family.family, { bindingId, environment: "production" }, d);
      vi.mocked(fetch).mockResolvedValue(new Response(null));
      expect(await pushTimesheetEvent(event, d)).toBe(1);
      expect(await pushTimesheetEvent(event, d)).toBe(0);
      expect(await outbox(bindingId)).toMatchObject([{ status: "sent", attempt_count: 1 }]);
      expect(fetch).toHaveBeenCalledTimes(1);
      const [target, options] = vi.mocked(fetch).mock.calls[0]!;
      expect(target).toMatch(/^https:\/\/api\.push\.apple\.com\/3\/device\/[0-9a-f]+$/);
      expect(options).toMatchObject({ method: "POST", redirect: "error", credentials: "omit" });
      const headers = new Headers(options?.headers);
      expect(headers.get("apns-topic")).toBe(IOS_PUSH_TOPIC);
      const [header, claims, sig] = headers.get("authorization")!.replace(/^bearer /, "").split(".");
      expect(JSON.parse(Buffer.from(header!, "base64url").toString()).kid).toBe("LIVE123456");
      expect(verify("sha256", Buffer.from(header + "." + claims),
        { key: productionPair.publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(sig!, "base64url"))).toBe(true);
      expect(http2.postPushHttp2).not.toHaveBeenCalled();
    });

    it("requires explicit gates and distinct production credentials without any generic fallback", async () => {
      const event = await submittedEvent(h);
      expect(iosPushConfig(liveEnv({ APNS_KEY_ID: undefined, APNS_PRIVATE_KEY_P8: undefined }))?.transport).toBe("cloudflare-fetch");
      for (const bad of [
        { APNS_PRODUCTION_KEY_ID: undefined }, { APNS_PRODUCTION_PRIVATE_KEY_P8: undefined },
        { APNS_PRODUCTION_KEY_ID: "KEY1234567" }, { APNS_PRODUCTION_PRIVATE_KEY_P8: p8 },
        { APNS_TRANSPORT: undefined }, { APNS_TRANSPORT: "other" }, { APNS_ENVIRONMENT: "sandbox" },
        { IOS_PUSH_REGISTRATION_MODE: undefined }, { IOS_PUSH_ENABLED: "false" }, { IOS_PUSH_REGISTRATION_ENABLED: "false" },
        { IOS_PUSH_QA_BINDINGS: "" }, { IOS_PUSH_QA_HOUSEHOLD_IDS: h.family }, { IOS_PUSH_QA_USER_IDS: h.owner.userId },
        { IOS_PUSH_TESTFLIGHT_QA_ENABLED: "true" }, { IOS_PUSH_SANDBOX_QA_ENABLED: "true" },
      ]) {
        const d = deps({ env: liveEnv(bad) });
        expect(iosPushConfig(d.env)).toBeNull();
        expect(await pushTimesheetEvent(event, d)).toBe(0);
        await deliverPendingIosPushes(d);
      }
      expect(registrationEnvironmentFor(h.owner.userId, liveEnv({ APNS_PRODUCTION_KEY_ID: undefined }))).toBeNull();
      expect(rpcCalls).toEqual([]);
      expect(fetch).not.toHaveBeenCalled();
      expect(http2.postPushHttp2).not.toHaveBeenCalled();
    });

    it("cancels if delivery is disabled after claiming", async () => {
      const db = makeDb(), config = liveEnv(), rpc = db.rpc;
      db.rpc = async (name, args) => {
        const result = await rpc(name, args);
        if (name === "ios_push_lease_live") config.IOS_PUSH_ENABLED = "false";
        return result;
      };
      const d = deps({ db, env: config });
      await reg(h.owner, h.family, { bindingId, environment: "production" }, d);
      expect(await pushTimesheetEvent(await submittedEvent(h), d)).toBe(1);
      expect(await outbox(bindingId)).toMatchObject([{ status: "cancelled" }]);
      expect(fetch).not.toHaveBeenCalled();
    });

    it("deduplicates ready and reminder pushes and rechecks caregiver eligibility", async () => {
      const family = await household(), d = deps({ env: liveEnv() });
      await reg(family.caregiver, family.family, { bindingId, environment: "production" }, d);
      const { timesheet } = await submittedEvent(family);
      const ready = { timesheet, kind: "ready" as const, versionKey: family.sheet };
      const reminder = { timesheet, kind: "reminder" as const, versionKey: "ready:" + family.sheet };
      vi.mocked(fetch).mockResolvedValue(new Response(null));
      expect(await pushTimesheetEvent(reminder, d)).toBe(0);
      await pg.query("update timesheets set status='draft' where id=$1", [family.sheet]);
      expect(await pushTimesheetEvent(ready, d)).toBe(1);
      expect(await pushTimesheetEvent(ready, d)).toBe(0);
      // The caregiver's own saved Push opt-out holds; an earlier household email switch does not stop Push.
      await pg.query("update timesheet_settings set notify_reminder=false where family_id=$1", [family.family]);
      await pg.query("insert into ofc_timesheet_private.timesheet_notification_preferences(family_id, user_id, event, email, push) values ($1, $2, 'reminder', true, false)", [family.family, family.caregiver.userId]);
      expect(await pushTimesheetEvent(reminder, d)).toBe(0);
      await pg.query("delete from ofc_timesheet_private.timesheet_notification_preferences where family_id=$1 and user_id=$2", [family.family, family.caregiver.userId]);
      expect(await pushTimesheetEvent(reminder, d)).toBe(1);
      expect(await pushTimesheetEvent(reminder, d)).toBe(0);
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(await outbox(bindingId)).toMatchObject([{ status: "sent" }, { status: "sent" }]);
    });
  });

  describe("TestFlight", () => {
    const productionUrl = "https://api.push.apple.com/3/device/aabb";
    const production = (over: Record<string, string | undefined> = {}) =>
      env({
        IOS_PUSH_REGISTRATION_MODE: "testflight_qa",
        IOS_PUSH_SANDBOX_QA_ENABLED: "false",
        IOS_PUSH_TESTFLIGHT_QA_ENABLED: "true",
        APNS_ENVIRONMENT: "production",
        APNS_PRODUCTION_KEY_ID: "PROD123456",
        APNS_PRODUCTION_PRIVATE_KEY_P8: p8,
        APNS_PRIVATE_KEY_P8: undefined,
        ...over,
      });
    const enroll = () =>
      production({
        IOS_PUSH_REGISTRATION_MODE: "testflight_enroll",
        IOS_PUSH_TESTFLIGHT_QA_ENABLED: "false",
        APNS_PRODUCTION_KEY_ID: undefined,
        APNS_PRODUCTION_PRIVATE_KEY_P8: undefined,
      });
    // Replace the deployment-specific identity pin only. The SQL fixture pins the same random trio.
    function pinFixture() {
      vi.spyOn(scope, "testFlightFixture").mockImplementation((e) =>
        e["IOS_PUSH_QA_HOUSEHOLD_IDS"] === h.family && e["IOS_PUSH_QA_USER_IDS"] === [h.owner.userId, h.caregiver.userId].join(",")
          ? { family: h.family, owner: h.owner.userId, caregiver: h.caregiver.userId }
          : null,
      );
    }

    it("pins the APNs host independently and rejects invalid environments before fetch", async () => {
      for (const bad of [
        url,
        productionUrl + "?x",
        productionUrl + "#",
        productionUrl + "a",
        productionUrl.replace("apple.com", "apple.com.evil"),
        productionUrl.replace("https:", "http:"),
      ]) {
        await expect(postPushFetch("production", bad, init)).rejects.toThrow("Invalid APNs destination");
      }
      await expect(postPushFetch("sandbox", productionUrl, init)).rejects.toThrow();
      await expect(postPushFetch("invalid" as never, url, init)).rejects.toThrow();
      expect(fetch).not.toHaveBeenCalled();
    });

    it("refuses a valid-looking but unpinned household even for enrollment", async () => {
      expect(registrationEnvironmentFor(h.owner.userId, enroll())).toBeNull();
      expect(iosPushConfig(production())).toBeNull();
      expect(await code(reg(h.owner, h.family, { environment: "production" }, deps({ env: enroll() })))).toBe("retryable");
      expect(rpcCalls).toEqual([]);
    });

    it("enrolls only the pinned household in production without any delivery or credentials", async () => {
      pinFixture();
      const d = deps({ env: enroll() });
      expect(registrationEnvironmentFor(h.owner.userId, d.env)).toBe("production");
      expect(registrationEnvironmentFor(randomUUID(), d.env)).toBeNull();
      expect(await code(reg(h.owner, h.family, { bindingId }, d))).toBe("conflict");
      expect(await code(reg(h.owner, null, { environment: "production" }, d))).toBe("forbidden");
      expect(await code(reg(h.owner, randomUUID(), { environment: "production" }, d))).toBe("forbidden");
      expect(await code(reg(await user(), h.family, { environment: "production" }, d))).toBe("forbidden");
      await reg(h.owner, h.family, { bindingId, environment: "production" }, d);
      expect(await pushTimesheetEvent(await submittedEvent(h), d)).toBe(0);
      expect(await deliverPendingIosPushes(d)).toEqual({ sent: 0, failed: 0 });
      expect(rpcCalls).toEqual(["register_ios_push_device"]);
      expect(fetch).not.toHaveBeenCalled();
    });

    it("fails closed on conflicting flags, transport, environment, keys, or device approval", () => {
      pinFixture();
      expect(iosPushConfig(production())?.environment).toBe("production");
      for (const bad of [
        { IOS_PUSH_ENABLED: "true" },
        { IOS_PUSH_ENABLED: undefined },
        { IOS_PUSH_SANDBOX_QA_ENABLED: "true" },
        { IOS_PUSH_TESTFLIGHT_QA_ENABLED: undefined },
        { IOS_PUSH_TESTFLIGHT_QA_ENABLED: "false" },
        { IOS_PUSH_REGISTRATION_ENABLED: "false" },
        { IOS_PUSH_QA_BINDINGS: undefined },
        { IOS_PUSH_QA_BINDINGS: h.owner.userId + ":" + bindingId + ":0" },
        { IOS_PUSH_REGISTRATION_MODE: "live" },
        { APNS_ENVIRONMENT: "sandbox" },
        { APNS_TRANSPORT: "node-http2" },
        { APNS_TRANSPORT: undefined },
        { APNS_PRODUCTION_KEY_ID: undefined },
        { APNS_PRODUCTION_PRIVATE_KEY_P8: undefined },
        { APNS_PRIVATE_KEY_P8: p8 },
        { APNS_PRODUCTION_KEY_ID: "KEY1234567" },
      ])
        expect(iosPushConfig(production(bad))).toBeNull();
      expect(iosPushConfig(env({ IOS_PUSH_TESTFLIGHT_QA_ENABLED: "true" }))).toBeNull();
      expect(iosPushConfig({ ...enroll(), IOS_PUSH_TESTFLIGHT_QA_ENABLED: "true" })).toBeNull();
      expect(registrationEnvironmentFor(h.caregiver.userId, production())).toBeNull();
    });

    it("renews only an unchanged approval and deduplicates owner and caregiver deliveries", async () => {
      pinFixture();
      const cg = randomUUID(),
        other = randomUUID(),
        t = token();
      const config = production({
        IOS_PUSH_QA_BINDINGS: [h.owner.userId + ":" + bindingId + ":1", h.caregiver.userId + ":" + cg + ":1"].join(","),
      });
      const d = deps({ env: config }),
        e = deps({ env: enroll() });
      const input = { bindingId, environment: "production" as const, token: t };
      await reg(h.owner, h.family, input, e);
      await reg(h.caregiver, h.family, { bindingId: cg, environment: "production" }, e);
      await reg(h.owner, h.family, { bindingId: other, environment: "production" }, e);
      await reg(h.owner, h.family, input, d);
      expect(await code(reg(h.owner, h.family, { ...input, token: token() }, d))).toBe("forbidden");
      expect(await code(reg(h.owner, h.family, { ...input, bindingId: other }, d))).toBe("forbidden");
      vi.mocked(fetch).mockResolvedValue(new Response(null));
      const event = await submittedEvent(h);
      expect(await pushTimesheetEvent(event, d)).toBe(1);
      expect(await pushTimesheetEvent(event, d)).toBe(0);
      const row = await one(
        "update timesheets set status='approved', reviewed_at=now() where id=$1 returning to_jsonb(reviewed_at)#>>'{}' as ts",
        [h.sheet],
      );
      expect(await pushTimesheetEvent({ ...event, kind: "approved", versionKey: h.sheet + ":" + row.ts }, d)).toBe(1);
      expect(await outbox(other)).toEqual([]);
      expect(vi.mocked(fetch).mock.calls.map((c) => c[1]?.body)).toEqual(
        [bindingId, cg].map((id) => JSON.stringify(iosPushPayload(id))),
      );
      for (const [target, options] of vi.mocked(fetch).mock.calls) {
        expect(target).toMatch(/^https:\/\/api\.push\.apple\.com\/3\/device\/[0-9a-f]+$/);
        expect(options).toMatchObject({ method: "POST", redirect: "error", credentials: "omit" });
        expect(new Headers(options?.headers).get("apns-topic")).toBe(IOS_PUSH_TOPIC);
      }
      expect(http2.postPushHttp2).not.toHaveBeenCalled();
    });

    it.each(["gate", "membership", "revision"])("rechecks TestFlight %s immediately before sending", async (change) => {
      pinFixture();
      const config: Record<string, string | undefined> = production(),
        db = makeDb(),
        rpc = db.rpc;
      await reg(h.owner, h.family, { bindingId, environment: "production" }, deps({ env: enroll() }));
      db.rpc = async (fn, args) => {
        if (fn === "ios_push_sandbox_lease_live") {
          if (change === "gate") config["IOS_PUSH_TESTFLIGHT_QA_ENABLED"] = "false";
          if (change === "membership") await pg.query("update family_members set active=false where id=$1", [h.member]);
          if (change === "revision")
            await pg.query("update ios_push_devices set revision=revision+1 where binding_id=$1", [bindingId]);
        }
        return rpc(fn, args);
      };
      try {
        expect(await pushTimesheetEvent(await submittedEvent(h), deps({ db, env: config }))).toBe(1);
        expect((await outbox(bindingId))[0]?.status).toBe("cancelled");
        expect(fetch).not.toHaveBeenCalled();
        expect(http2.postPushHttp2).not.toHaveBeenCalled();
      } finally {
        await pg.query("update family_members set active=true where id=$1", [h.member]);
      }
    });

    it("excludes sandbox bindings, mixed policies, general claims and stale QA leases", async () => {
      pinFixture();
      const db = makeDb(),
        policy = iosPushConfig(production())!.qa!;
      const args = {
        _family: h.family,
        _kind: "submitted",
        _version_key: (await submittedEvent(h)).versionKey,
        _recipient: h.owner.userId,
        _timesheet: h.sheet,
      };
      await reg(h.owner, h.family, { bindingId });
      expect((await db.rpc("enqueue_ios_push_sandbox", { ...args, _policy: policy })).data).toBe(0);
      await pg.exec("truncate ofc_push_private.ios_push_devices cascade");
      await reg(h.owner, h.family, { bindingId, environment: "production" }, deps({ env: enroll() }));
      const sandbox = iosPushConfig(env())!.qa!;
      for (const bad of [
        sandbox,
        { ...policy, mode: "sandbox_qa" },
        { ...policy, environment: null },
        { ...policy, environment: "sandbox" },
      ]) {
        expect((await db.rpc("enqueue_ios_push_sandbox", { ...args, _policy: bad })).data).toBe(0);
      }
      expect((await db.rpc("enqueue_ios_push_sandbox", { ...args, _policy: policy })).data).toBe(1);
      expect((await db.rpc("claim_ios_push_deliveries", { _limit: 25, _lease_seconds: 60 })).data).toEqual([]);
      expect((await db.rpc("claim_ios_push_sandbox", { _policy: sandbox })).data).toEqual([]);
      const claim = (await db.rpc("claim_ios_push_sandbox", { _policy: policy })).data as {
        id: string;
        lease_token: string;
      }[];
      const lease = {
        _id: claim[0]!.id,
        _lease: claim[0]!.lease_token,
        _binding: bindingId,
        _revision: 1,
        _recipient: h.owner.userId,
      };
      expect((await db.rpc("ios_push_sandbox_lease_live", { ...lease, _policy: policy })).data).toBe(true);
      expect((await db.rpc("ios_push_sandbox_lease_live", { ...lease, _policy: sandbox })).data).toBe(false);
      await revokeIosPushDevice(h.owner, bindingId, deps({ env: {} }));
      expect((await db.rpc("ios_push_sandbox_lease_live", { ...lease, _policy: policy })).data).toBe(false);
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  it("requires explicit selection and keeps all existing gates closed", () => {
    expect(iosPushConfig(enabledEnv())).toBeNull();
    expect(iosPushConfig(env())?.transport).toBe("cloudflare-fetch");
    for (const e of [
      env({ APNS_TRANSPORT: "other" }), env({ APNS_ENVIRONMENT: "production" }),
      env({ IOS_PUSH_ENABLED: "true" }), env({ IOS_PUSH_REGISTRATION_ENABLED: "false" }),
      env({ IOS_PUSH_REGISTRATION_MODE: "qa", IOS_PUSH_QA_USER_IDS: randomUUID() }),
      env({ IOS_PUSH_QA_USER_IDS: randomUUID() }), env({ APNS_PRIVATE_KEY_P8: undefined }),
    ]) expect(iosPushConfig(e)).toBeNull();
    vi.stubGlobal("fetch", undefined);
    expect(iosPushConfig(env())).toBeNull();
  });

  it("cannot enqueue, claim or send for an allowlisted registration-only QA user", async () => {
    const h = await household(), bindingId = randomUUID();
    const qa = deps({ env: env({ IOS_PUSH_REGISTRATION_MODE: "qa", IOS_PUSH_QA_USER_IDS: h.owner.userId }) });
    await reg(h.owner, h.family, { bindingId }, qa);
    expect(await pushTimesheetEvent(await submittedEvent(h), qa)).toBe(0);
    expect(await deliverPendingIosPushes(qa)).toEqual({ sent: 0, failed: 0 });
    expect(await outbox(bindingId)).toHaveLength(0);
    expect(rpcCalls).toEqual(["register_ios_push_device"]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("pins the exact sandbox destination and does not follow redirects or expose network errors", async () => {
    for (const bad of [url.replace("sandbox.", ""), url.replace("https:", "http:"),
      url.replace(".com/", ".com.example/"), url + "?a=b", url + "/extra", url + "a"]) {
      await expect(postPushFetch("sandbox", bad, init)).rejects.toThrow("Invalid APNs destination");
    }
    expect(fetch).not.toHaveBeenCalled();
    vi.mocked(fetch).mockRejectedValueOnce(new Error(url));
    await expect(postPushFetch("sandbox", url, init)).rejects.toThrow(/^Push transport failed$/);
    expect(fetch).toHaveBeenCalledWith(url, expect.objectContaining({
      method: "POST", redirect: "error", credentials: "omit", signal: expect.any(AbortSignal),
    }));
    expect(http2.postPushHttp2).not.toHaveBeenCalled();
  });

  it("bounds the response stream and preserves rejection metadata", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response("x".repeat(8193)))
      .mockResolvedValueOnce(Response.json({ reason: "Unregistered", timestamp: 42 }, { status: 410 }));
    await expect(postPushFetch("sandbox", url, init)).rejects.toThrow("Push transport failed");
    const r = await postPushFetch("sandbox", url, init);
    expect(interpretApnsResponse(r.status, null, await r.text())).toEqual({
      outcome: "unregistered", code: "Unregistered", invalidatedAt: new Date(42).toISOString(),
    });
  });

  it("uses the original retry loop and preserves provider headers and receipt", async () => {
    const t = token();
    const d = deps({ env: env(), now: () => Date.now() - 60_000 });
    await reg(h.owner, h.family, { bindingId, token: t });
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
      .mockResolvedValueOnce(new Response(null, { headers: { "apns-id": "abc-123" } }));
    await pushTimesheetEvent(await submittedEvent(h), d);
    expect(fetch).toHaveBeenCalledTimes(3);
    for (const [target, options] of vi.mocked(fetch).mock.calls) {
      expect(target).toBe("https://api.sandbox.push.apple.com/3/device/" + t);
      const headers = new Headers(options?.headers);
      expect(headers.get("apns-topic")).toBe(IOS_PUSH_TOPIC);
      expect(headers.get("authorization")?.startsWith("bearer ")).toBe(true);
      expect(options?.body).toBe(JSON.stringify(iosPushPayload(bindingId)));
    }
    expect((await outbox(bindingId))[0]).toMatchObject({ status: "sent", attempt_count: 3, apns_id: "abc-123" });
    expect(http2.postPushHttp2).not.toHaveBeenCalled();
  });

  it("fails closed on incomplete or ambiguous scope and rejects production registration", () => {
    for (const over of [
      { IOS_PUSH_SANDBOX_QA_ENABLED: undefined }, { IOS_PUSH_ENABLED: undefined },
      { IOS_PUSH_QA_HOUSEHOLD_IDS: "" }, { IOS_PUSH_QA_HOUSEHOLD_IDS: h.family + "," + randomUUID() },
      { IOS_PUSH_QA_USER_IDS: [h.owner.userId,h.owner.userId].join(",") },
      { IOS_PUSH_QA_BINDINGS: undefined }, { IOS_PUSH_QA_BINDINGS: randomUUID() + ":" + bindingId + ":1" },
      { IOS_PUSH_QA_BINDINGS: h.owner.userId + ":" + bindingId + ":0" },
      { IOS_PUSH_QA_BINDINGS: Array(2).fill(h.owner.userId + ":" + bindingId + ":1").join(",") },
      { APNS_TRANSPORT: "node-http2" }, { APNS_ENVIRONMENT: "production" },
      { IOS_PUSH_REGISTRATION_MODE: "qa", APNS_ENVIRONMENT: "production" },
    ]) {
      expect(iosPushConfig(env(over))).toBeNull();
      expect(registrationEnvironmentFor(h.owner.userId, env(over))).toBeNull();
    }
  });

  it("only renews the approved session, token and revision", async () => {
    const opts = { bindingId, token: token() }, d = deps({ env: env() });
    await reg(h.owner, h.family, opts);
    expect((await reg(h.owner, h.family, opts, d)).revision).toBe(1);
    expect(await code(reg(h.owner, h.family, { bindingId }, d))).toBe("forbidden");
    expect(await code(reg(h.owner, h.family, {}, d))).toBe("forbidden");
    expect(await code(reg(h.owner, h.family, { ...opts, environment: "production" }, d))).toBe("conflict");
    expect(registrationEnvironmentFor(h.caregiver.userId, d.env)).toBeNull();
    expect((await device(bindingId)).revision).toBe("1");
  });

  it("delivers only to the pinned recipient on each transition and deduplicates", async () => {
    const cg = randomUUID(), other = randomUUID(), d = deps({ env: sandboxEnv(h, bindingId, cg) });
    await reg(h.owner, h.family, { bindingId });
    await reg(h.owner, h.family, { bindingId: other });
    await reg(h.caregiver, h.family, { bindingId: cg });
    vi.mocked(fetch).mockResolvedValue(new Response(null));
    const event = await submittedEvent(h);
    expect(await pushTimesheetEvent(event, d)).toBe(1);
    expect(await pushTimesheetEvent(event, d)).toBe(0);
    const row = await one("update timesheets set status='approved', reviewed_at=now() where id=$1 returning to_jsonb(reviewed_at)#>>'{}' as ts", [h.sheet]);
    expect(await pushTimesheetEvent({ ...event, kind: "approved", versionKey: h.sheet + ":" + row.ts }, d)).toBe(1);
    expect(await outbox(other)).toEqual([]);
    expect(vi.mocked(fetch).mock.calls.map(c => c[1]?.body)).toEqual([bindingId,cg].map(id => JSON.stringify(iosPushPayload(id))));
  });

  it("rejects a different household even if both allowlists are misconfigured to match it", async () => {
    const other = await household();
    await reg(other.owner, other.family, { bindingId });
    const event = await submittedEvent(other);
    for (const config of [env(), sandboxEnv(other,bindingId)]) {
      expect(await pushTimesheetEvent(event, deps({ env: config }))).toBe(0);
    }
    expect(await outbox(bindingId)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("excludes production devices before enqueue", async () => {
    await reg(h.owner,h.family,{ bindingId, environment: "production" },deps({ env: liveEnv() }));
    expect(await pushTimesheetEvent(await submittedEvent(h), deps({ env: env() }))).toBe(0);
    expect(await outbox(bindingId)).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("isolates normal claims and rejects a stale approval before taking a lease", async () => {
    const db = makeDb(), policy = iosPushConfig(env())!.qa!;
    await reg(h.owner,h.family,{ bindingId });
    const args = { _family: h.family, _kind: "submitted", _version_key: (await submittedEvent(h)).versionKey,
      _recipient: h.owner.userId, _timesheet: h.sheet };
    expect((await db.rpc("enqueue_ios_push_sandbox",{ ...args, _policy: policy })).data).toBe(1);
    expect((await db.rpc("claim_ios_push_deliveries",{ _limit: 25, _lease_seconds: 60 })).data).toEqual([]);
    policy.devices[bindingId]!.revision++;
    expect((await db.rpc("claim_ios_push_sandbox",{ _policy: policy })).data).toEqual([]);
    expect((await outbox(bindingId))[0]).toMatchObject({ status: "pending", attempt_count: 0 });
  });

  it.each(["membership", "switch", "missing RPC"])("fails closed on changed %s without fallback", async change => {
    const db = makeDb(), rpc = db.rpc, config = env();
    await reg(h.owner,h.family,{ bindingId });
    db.rpc = async (fn,args) => {
      if (change === "missing RPC") return { data: null, error: { message: "missing function" } };
      if (fn === "ios_push_sandbox_lease_live") {
        if (change === "membership") await pg.query("update family_members set active=false where id=$1",[h.member]);
        else config.IOS_PUSH_REGISTRATION_ENABLED = "false";
      }
      return rpc(fn,args);
    };
    try {
      expect(await pushTimesheetEvent(await submittedEvent(h), deps({ db, env: config }))).toBe(change === "missing RPC" ? 0 : 1);
      if (change !== "missing RPC") expect((await outbox(bindingId))[0]?.status).toBe("cancelled");
      expect(fetch).not.toHaveBeenCalled();
      expect(http2.postPushHttp2).not.toHaveBeenCalled();
    } finally {
      await pg.query("update family_members set active=true where id=$1",[h.member]);
    }
  });

  it("grants only the service access to all four sandbox RPCs", async () => {
    for (const role of ["anon","authenticated","sandbox_exec","service_role"]) {
      const row = await one(`select count(*)::int as n from pg_proc where
        (proname like '%ios_push_sandbox%' or proname in ('qa_device','qa_event'))
        and has_function_privilege($1::name,oid,'execute')`,[role]);
      expect(row.n).toBe(role === "service_role" ? 4 : 0);
    }
  });
  describe("review pushes", () => {
    beforeAll(async () => {
      await pg.exec(`set search_path=public;
        alter table families add timezone text, add babysitter_calendar_source_id uuid;
        alter table family_members add timesheet_start_date date;
        alter table timesheets add period_end date;
        create table babysitter_schedule_drafts(id uuid,family_id uuid,month date,revision int,content jsonb);
        create table profiles(id uuid primary key,display_name text);
        create table events(id uuid,family_id uuid,updated_at timestamptz,calendar_source_id uuid);
      create table babysitter_shifts(family_id uuid,event_id uuid,assignment text,assignee_member_id uuid,family_user_id uuid);
      create table timesheet_reconcile_jobs(family_id uuid,member_ids uuid[]);
      create table babysitter_schedule_publish_runs(id uuid default gen_random_uuid(),family_id uuid,draft_id uuid,
        month date,draft_revision int,status text,started_by uuid,completed_at timestamptz);
      create table babysitter_schedule_publish_previews(id uuid default gen_random_uuid(),family_id uuid,draft_id uuid,
        draft_revision int,created_by uuid,plan jsonb,event_versions jsonb);
      create table babysitter_schedule_publish_ops(id uuid default gen_random_uuid(),family_id uuid,run_id uuid,draft_id uuid,
        draft_revision int,op_key text,draft_shift_id uuid,kind text,status text,payload jsonb,event_id uuid,
        updated_at timestamptz,last_error text,unique(family_id,op_key));
        create function lock_timesheet_household(uuid) returns void language sql as 'select pg_advisory_xact_lock(1)';`);
      for (const path of ["migrations/0111_schedule_agreements", "migrations/0112_schedule_management", "migrations/0113_schedule_enrollment", "migrations/0114_schedule_push"]) {
        await pg.transaction(tx => tx.exec(readFileSync("drizzle/" + path + ".sql", "utf8")));
      }
      await pg.exec("set search_path=ofc_push_private,public");
    });
    it("restricts aggregate and dispatch to the service", async () => {
      for (const role of ["anon","authenticated","sandbox_exec","service_role"]) {
        const row = await one(`select count(*)::int as n from pg_proc where
          proname in ('review_badge_count','review_push_live','register_review_device','schedule_push_prefs','schedule_push_wanted','refresh_review_pushes')
          and has_function_privilege($1::name,oid,'execute')`,[role]);
        expect(row.n).toBe(role === "service_role" ? 6 : 0);
      }
    });
    async function setup() {
      const family = await household(), draftId = randomUUID(), agreementId = randomUUID();
      const mock = apns([{status:200}]);
      const d = deps({env:liveEnv({IOS_REVIEW_PUSH_ENABLED:"true", IOS_REVIEW_PUSH_QA_USER_IDS:[family.owner.userId,family.caregiver.userId].join(",")}),fetch:mock.fetch});
      await pg.query("insert into babysitter_schedule_drafts values($1,$2,'2027-01-01',1)",[draftId,family.family]);
      const enroll = (who: H["owner"], alerts: boolean, badges: boolean, bindingId = randomUUID(), deviceToken = token()) =>
        registerIosPushDevice(who, {bindingId, token:deviceToken, environment:"production", familyId:family.family, routing:{alerts,badges}}, d);
      const opt = (who: H["owner"], kind="review", enabled=true) =>
        one("select schedule_push_prefs($1,$2,$3,$4)",[who.userId,family.family,kind,enabled]);
      async function state(version:number, status:string) {
        const s = { familyId:family.family, agreementId, draftId, draftRevision:1, month:"2027-01", version,
          ownerId:family.owner.userId, roster:{[family.member]:family.caregiver.userId}, accepted:{}, status };
        await pg.query("insert into schedule_agreement_log values($1,'2027-01-01',$2,$3,$4,gen_random_uuid(),'{}',$5)",
          [family.family,agreementId,version,family.owner.userId,s]);
        await pg.query("select schedule_private.sync_notices($1,$2)",[s,status==="published"]);
      }
      return { ...family, mock, d, enroll, opt, state,
        queue: () => one("select refresh_review_pushes($1,true,true,$2) as n",[family.family,[family.owner.userId,family.caregiver.userId]]),
        run: () => refreshReviewPushes(family.family,d),
        payloads: () => mock.sent.map(r => JSON.parse(r.body)) };
    }

    it("restricts global recovery and previously queued alerts and badges to current QA accounts", async () => {
      const a = await setup();
      await a.enroll(a.owner,false,true);
      await a.enroll(a.caregiver,true,true);
      await a.opt(a.caregiver);
      await a.state(1,"awaiting_caregivers");
      const env = a.d.env!;
      for (const ids of [undefined, "", "*", a.owner.userId + ",bad", [a.owner.userId,a.caregiver.userId,randomUUID()].join(",")]) {
        env.IOS_REVIEW_PUSH_QA_USER_IDS = ids;
        await refreshReviewPushes(null,a.d);
      }
      expect(a.payloads()).toEqual([]);
      expect((await one("select count(*)::int as n from push_notification_outbox where family_id=$1",[a.family])).n).toBe(0);
      env.IOS_REVIEW_PUSH_QA_USER_IDS = a.owner.userId;
      await refreshReviewPushes(null,a.d);
      expect(a.payloads()).toEqual([{aps:{badge:1}}]);
      expect((await one("select count(*)::int as n from push_notification_outbox where recipient_user_id=$1",[a.caregiver.userId])).n).toBe(0);
      expect((await a.queue()).n).toBe(2);
      await deliverPendingIosPushes(a.d);
      expect(a.payloads()).toHaveLength(1);
    });

    it("alerts the current recipient once per proposal, change and revision, and only after successful publication", async () => {
      const a = await setup();
      for (const who of [a.caregiver,a.owner]) {
        await a.enroll(who,true,false);
        await a.opt(who);
      }
      await a.opt(a.caregiver,"published");
      await reg(a.caregiver,a.family,{environment:"production"},a.d); // 3.1
      await pg.query("insert into schedule_private.preferences values($1,$2,false,false)",[a.family,a.caregiver.userId]);
      for (const [i,status] of ["awaiting_caregivers","awaiting_owner","awaiting_caregivers","published"].entries()) {
        await a.state(i+1,status);
        await a.run();
        await a.run();
        expect(a.mock.sent).toHaveLength(Math.min(i+1,3));
      }
      await pg.query("insert into schedule_agreement_publications select family_id,month,agreement_id,seq,'published' from schedule_agreement_log where family_id=$1 and seq=4",[a.family]);
      await a.run();
      expect(a.payloads().map(p=>p.aps.alert.body)).toEqual([...Array(3).fill("A schedule needs your review."),"Your schedule was published."]);
      const [care,owner,again,published] = a.payloads().map(p=>p.ofc.bindingId);
      expect(care).not.toBe(owner);
      expect([again,published]).toEqual([care,care]);
      expect(new Set(a.payloads().map(p=>p.ofc.notice)).size).toBe(4);
    });

    it("updates closed devices across households, replaces obsolete counts and clears to zero without alerts", async () => {
      const a = await setup(), other = await household();
      await pg.query("insert into family_users(family_id,user_id,role) values($1,$2,'owner')",[other.family,a.owner.userId]);
      await a.enroll(a.owner,false,true);
      await a.enroll(a.owner,false,true);
      await a.enroll(a.caregiver,true,false);
      await a.state(1,"awaiting_owner");
      await a.run();
      await a.run();
      expect(a.payloads()).toEqual(Array(2).fill({aps:{badge:3}}));
      await a.state(2,"awaiting_caregivers");
      expect((await a.queue()).n).toBe(2);
      await pg.query("update timesheets set status='approved' where id=$1",[other.sheet]);
      await refreshReviewPushes(other.family,a.d);
      await pg.query("update timesheets set status='approved' where id=$1",[a.sheet]);
      await a.run();
      expect(a.payloads().map(p=>p.aps.badge)).toEqual([3,3,1,1,0,0]);
      for (const req of a.mock.sent) expect(req.headers).toMatchObject({"apns-expiration":"0","apns-collapse-id":"ofc-review-badge"});
    });

    it("rechecks leased badges, changed heads, preferences and withdrawn caregiver access", async () => {
      const a = await setup();
      await a.enroll(a.caregiver,true,true);
      await a.opt(a.caregiver);
      await a.state(1,"awaiting_caregivers");
      expect((await a.queue()).n).toBe(2);
      await a.state(2,"awaiting_owner");
      await deliverPendingIosPushes(a.d);
      expect(a.payloads().some(p=>p.ofc || p.aps.badge)).toBe(false);
      await a.run();
      expect(a.payloads()).toEqual([{aps:{badge:0}}]);
      await a.state(3,"awaiting_caregivers");
      await a.queue();
      await a.opt(a.caregiver,"review",false);
      await deliverPendingIosPushes(a.d);
      expect(a.payloads().at(-1)).toEqual({aps:{badge:1}});
      await a.opt(a.caregiver);
      await a.state(4,"awaiting_caregivers");
      await a.queue();
      await pg.query("update family_members set active=false where id=$1",[a.member]);
      await deliverPendingIosPushes(a.d);
      expect(a.payloads()).toHaveLength(2);
      expect((await one("select review_badge_count($1) as n",[a.caregiver.userId])).n).toBe(0);
    });

    it("drains the new count immediately when another device resolves a sheet during transport", async () => {
      const a = await setup();
      await a.enroll(a.owner,false,true);
      let queuedDuringSend = -1;
      a.d.fetch = async (url, init) => {
        if (queuedDuringSend === -1) {
          await pg.query("update timesheets set status='approved' where id=$1",[a.sheet]);
          queuedDuringSend = (await a.queue()).n;
        }
        return a.mock.fetch(url,init);
      };
      await a.run();
      expect(queuedDuringSend).toBe(0);
      expect(a.payloads()).toEqual([{aps:{badge:1}},{aps:{badge:0}}]);
    });

    it("keeps a retry durable, then cancels it on device opt-out even with alerts enabled", async () => {
      const a = await setup(), id = randomUUID(), deviceToken = token();
      await a.enroll(a.owner,true,true,id,deviceToken);
      await refreshReviewPushes(a.family,{...a.d,env:liveEnv()});
      expect(await outbox(id)).toEqual([]);
      await refreshReviewPushes(a.family,{...a.d,fetch:apns(["throw"]).fetch});
      expect((await outbox(id))[0]?.status).toBe("pending");
      await a.enroll(a.owner,true,false,id,deviceToken);
      await pg.query("update push_notification_outbox set next_attempt_at=now() where binding_id=$1",[id]);
      await deliverPendingIosPushes(a.d);
      expect((await outbox(id))[0]?.status).toBe("cancelled");
      expect(a.payloads()).toEqual([]);
    });

    it("recovers a missed caregiver workspace send from current notices, never another household's notices", async () => {
      const a = await setup(), other = await setup();
      await pg.query("insert into caregiver_workspaces values($1)", [a.caregiver.userId]);
      await a.opt(a.caregiver);
      await other.opt(other.caregiver);
      const wanted = await one("select schedule_push_wanted($1,null) as wanted",[a.caregiver.userId]);
      expect(wanted.wanted).toBe(true);
      await registerIosPushDevice(a.caregiver, {
        bindingId:randomUUID(), token:token(), environment:"production", familyId:null, routing:{alerts:true,badges:true},
      },a.d);
      await a.state(1,"awaiting_caregivers");
      await other.state(1,"awaiting_caregivers");
      await refreshReviewPushes(null,a.d);
      await refreshReviewPushes(null,a.d);
      const expected = await one("select id from schedule_private.notices where recipient=$1",[a.caregiver.userId]);
      expect(a.payloads()).toHaveLength(2);
      expect(a.payloads().find(p=>p.ofc)?.ofc.notice).toBe(expected.id);
      expect(a.payloads()).toContainEqual({aps:{badge:1}});
    });

    it("limits schedule-only registrations to verified roles and excludes other accounts and inactive periods", async () => {
      const a = await setup(), unrelated = await user();
      await pg.query("update families set timesheets_enabled=false where id=$1",[a.family]);
      await pg.query("update family_users set role='editor' where user_id=$1",[a.owner.userId]);
      expect(await code(a.enroll(unrelated,true,true))).toBe("forbidden");
      await expect(a.opt(unrelated)).rejects.toThrow("Unavailable");
      await a.opt(a.owner);
      await a.enroll(a.owner,true,true);
      await a.state(1,"awaiting_owner");
      await a.run();
      expect(a.payloads()).toContainEqual({aps:{badge:1}});
      expect(a.payloads().some(p=>p.ofc?.intent==="schedule")).toBe(true);
      await pg.query("update families set timesheets_enabled=true where id=$1",[a.family]);
      await pg.query("update timesheets set status='draft',period_end=current_date-3 where id=$1",[a.sheet]);
      const count = async () => (await one("select review_badge_count($1) as n",[a.caregiver.userId])).n;
      expect(await count()).toBe(1);
      await pg.query("update family_members set timesheet_start_date=current_date where id=$1",[a.member]);
      expect(await count()).toBe(0);
      await pg.query("update timesheets set status='needs_correction',period_end=current_date where id=$1",[a.sheet]);
      expect(await count()).toBe(1);
    });
  });
});
