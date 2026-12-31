/**
 * iOS push notifications (APNs), server-only.
 *
 * Registration and delivery are separately gated. Delivery also requires registration.
 * Device tokens are stored AES-GCM encrypted with a separate keyed HMAC for lookup; they
 * are never logged or returned. All database work goes through service-only functions.
 */
import { resolveTimesheetPrefs } from "@/lib/timesheet-notification-prefs.server";
import { qaPolicy, qaRecipient, testFlightFixture, type QaPolicy } from "./ios-push-sandbox.server";
import { postPushFetch } from "./ios-push-fetch.server";
import { postPushHttp2, supportsPushHttp2 } from "./ios-push-http2.server";
import { hasFeature } from "@/lib/features";
import { scheduleAgreementsEnabled } from "./schedule-agreement-gate";
import { reviewPushPayload, type ReviewDelivery, type ReviewPushKind, IOS_PUSH_TOPIC, iosPushPayload, type IosPushEnvironment, type IosPushKind, type RegisterIosPushInput } from "@/lib/ios-push";

type AnyDb = { from: (t: string) => any; rpc: (f: string, a: unknown) => any };
type Env = Record<string, string | undefined>;
type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ status: number; headers: { get(name: string): string | null }; text(): Promise<string> }>;

export interface PushDeps {
  db?: AnyDb;
  env?: Env;
  fetch?: FetchLike;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

export type PushErrorCode = "validation" | "forbidden" | "unauthenticated" | "conflict" | "retryable";
const PUSH_ERROR_TEXT: Record<PushErrorCode, string> = {
  validation: "Invalid request",
  forbidden: "Not allowed",
  unauthenticated: "Please sign in again",
  conflict: "This device registration can't be used",
  retryable: "Try again later",
};
/** Generic by design: never carries token, account or household details. */
export class PushError extends Error {
  constructor(readonly code: PushErrorCode) {
    super(PUSH_ERROR_TEXT[code]);
  }
}

/* ------------------------------------------------------------------ config */

export interface PushConfig {
  qa: QaPolicy | null;
  transport: "node-http2" | "cloudflare-fetch";
  teamId: string;
  keyId: string;
  privateKeyP8: string;
  environment: IosPushEnvironment;
  encryptionKey: Uint8Array;
  hmacKey: Uint8Array;
}

function decodeBase64(value: string | undefined): Uint8Array | null {
  const text = value?.trim();
  if (!text || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(text)) return null;
  try {
    const raw = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  } catch {
    return null;
  }
}

// Keep the list internal. A bad entry invalidates the entire QA configuration.
const QA_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function iosRegistrationConfig(env: Env = process.env) {
  if (env["IOS_PUSH_REGISTRATION_ENABLED"] !== "true") return null;
  const mode = env["IOS_PUSH_REGISTRATION_MODE"];
  const raw = env["IOS_PUSH_QA_USER_IDS"];
  let allowed: Set<string> | undefined;
  const testFlight = mode === "testflight_enroll" || mode === "testflight_qa";
  if (testFlight && (env["APNS_ENVIRONMENT"] !== "production" || env["APNS_TRANSPORT"] !== "cloudflare-fetch" ||
      env["IOS_PUSH_ENABLED"] !== "false" || env["IOS_PUSH_SANDBOX_QA_ENABLED"] !== "false")) return null;
  const fixture = testFlight ? testFlightFixture(env) : null;
  const qa = qaPolicy(env, fixture);
  if (mode === "testflight_enroll") {
    if (!fixture || env["IOS_PUSH_TESTFLIGHT_QA_ENABLED"] !== "false") return null;
    allowed = new Set([fixture.owner, fixture.caregiver]);
  } else if (mode === "sandbox_qa" || mode === "testflight_qa") {
    if (!qa) return null;
    allowed = new Set(Object.values(qa.devices).map(d => d.user));
  } else if (mode === "qa") {
    if (env["APNS_ENVIRONMENT"] !== "sandbox") return null;
    const ids = raw?.split(",").map(id => id.trim().toLowerCase());
    if (!ids || !ids.every(id => QA_UUID.test(id))) return null;
    allowed = new Set(ids);
  } else if (mode !== "live" || raw !== undefined || env["IOS_PUSH_ENABLED"] !== "true" ||
      env["IOS_PUSH_QA_HOUSEHOLD_IDS"] !== undefined || env["IOS_PUSH_QA_BINDINGS"] !== undefined ||
      ![undefined, "false"].includes(env["IOS_PUSH_TESTFLIGHT_QA_ENABLED"]) ||
      ![undefined, "false"].includes(env["IOS_PUSH_SANDBOX_QA_ENABLED"])) {
    // Never interpret a missing mode or a leftover QA list as unrestricted access.
    return null;
  }
  const environment = env["APNS_ENVIRONMENT"];
  const encryptionKey = decodeBase64(env["PUSH_TOKEN_ENCRYPTION_KEY"]);
  const hmacKey = decodeBase64(env["PUSH_TOKEN_HMAC_KEY"]);
  if (environment !== "sandbox" && environment !== "production") return null;
  if (!encryptionKey || encryptionKey.length !== 32 || !hmacKey || hmacKey.length < 32) return null;
  if (hmacKey.length === encryptionKey.length && encryptionKey.every((v, i) => hmacKey[i] === v)) return null;
  const liveProduction = mode === "live" && environment === "production";
  const provider = liveProduction ? providerConfig(env, environment, qa) : null;
  if (liveProduction && !provider) return null;
  return { mode, provider, qa, fixture, allowed, environment, encryptionKey, hmacKey } as const;
}

// Both handlers use only the user ID supplied by verified-account middleware.
function allowsRegistration(config: NonNullable<ReturnType<typeof iosRegistrationConfig>>, userId: string) {
  return config.mode === "live" || config.allowed?.has(userId.toLowerCase()) === true;
}

export function registrationEnvironmentFor(userId: string, env: Env = process.env): IosPushEnvironment | null {
  const config = iosRegistrationConfig(env);
  return config && allowsRegistration(config, userId) ? config.environment : null;
}

export function iosPushConfig(env: Env = process.env): PushConfig | null {
  const registration = iosRegistrationConfig(env);
  if (!registration || (registration.mode !== "live" && !registration.qa)) return null;
  const { environment, encryptionKey, hmacKey, qa } = registration;
  const provider = registration.provider ?? providerConfig(env, environment, qa);
  return provider && { ...provider, environment, encryptionKey, hmacKey, qa };
}

// Called only after the explicit live or controlled QA gates have passed.
function providerConfig(env: Env, environment: IosPushEnvironment, qa: QaPolicy | null) {
  const production = environment === "production";
  const transport = env["APNS_TRANSPORT"] ?? (production ? undefined : "node-http2");
  if (transport === "cloudflare-fetch") {
    if ((qa ? environment !== qa.environment : !production) || typeof globalThis.fetch !== "function" ||
        typeof globalThis.AbortSignal?.timeout !== "function") return null;
  } else if (transport !== "node-http2" || !supportsPushHttp2()) return null;
  const teamId = env["APNS_TEAM_ID"]?.trim() ?? "";
  const keyId = env[production ? "APNS_PRODUCTION_KEY_ID" : "APNS_KEY_ID"]?.trim() ?? "";
  const privateKeyP8 = env[production ? "APNS_PRODUCTION_PRIVATE_KEY_P8" : "APNS_PRIVATE_KEY_P8"]?.trim() ?? "";
  if (production && (keyId === env["APNS_KEY_ID"]?.trim() || privateKeyP8.replace(/\s/g, "") === env["APNS_PRIVATE_KEY_P8"]?.replace(/\s/g, ""))) return null;
  if (!/^[A-Z0-9]{10}$/.test(teamId) || !/^[A-Z0-9]{10}$/.test(keyId)) return null;
  if (!/^-----BEGIN PRIVATE KEY-----[A-Za-z0-9+/=\s]+-----END PRIVATE KEY-----$/.test(privateKeyP8)) return null;
  return { transport, teamId, keyId, privateKeyP8 } as const;
}

/* ------------------------------------------------------------------ crypto */

const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const b64url = (bytes: Uint8Array) => b64(bytes).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const utf8 = (text: string) => new TextEncoder().encode(text);
const buffer = (bytes: Uint8Array) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;

export async function encryptPushToken(token: string, key: Uint8Array): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aes = await crypto.subtle.importKey("raw", buffer(key), "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: buffer(iv) }, aes, buffer(utf8(token))));
  return `v1.${b64(iv)}.${b64(sealed)}`;
}

export async function decryptPushToken(ciphertext: string, key: Uint8Array): Promise<string> {
  const [version, iv, sealed] = ciphertext.split(".");
  const ivBytes = decodeBase64(iv), sealedBytes = decodeBase64(sealed);
  if (version !== "v1" || !ivBytes || !sealedBytes) throw new Error("unreadable device token");
  const aes = await crypto.subtle.importKey("raw", buffer(key), "AES-GCM", false, ["decrypt"]);
  return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: buffer(ivBytes) }, aes, buffer(sealedBytes)));
}

/** Keyed lookup value: equal tokens match without the token being stored in the clear. */
export async function pushTokenHmac(environment: IosPushEnvironment, token: string, key: Uint8Array): Promise<string> {
  const mac = await crypto.subtle.importKey("raw", buffer(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const out = new Uint8Array(await crypto.subtle.sign("HMAC", mac, buffer(utf8(`${IOS_PUSH_TOPIC}:${environment}:${token}`))));
  return Array.from(out, b => b.toString(16).padStart(2, "0")).join("");
}

/* ----------------------------------------------------- register and revoke */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function database(deps: PushDeps): Promise<AnyDb> {
  if (deps.db) return deps.db;
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin as unknown as AnyDb;
}

function rpcFailure(message: string | undefined): PushError {
  const text = message ?? "";
  if (text.includes("push_conflict")) return new PushError("conflict");
  if (text.includes("push_unauthenticated")) return new PushError("unauthenticated");
  if (text.includes("push_forbidden")) return new PushError("forbidden");
  if (text.includes("push_invalid")) return new PushError("validation");
  return new PushError("retryable"); // includes push_rate_limited and any infrastructure problem
}

/**
 * Is this signed-in user allowed to receive timesheet pushes in this scope?
 * Household: a real membership that is an owner, or a linked caregiver with Timesheets on.
 * null: the user's own private caregiver workspace. Connected households are never inferred.
 */
export async function assertPushScope(db: AnyDb, userId: string, familyId: string | null): Promise<void> {
  if (familyId === null) {
    const own = await db.from("caregiver_workspaces").select("user_id").eq("user_id", userId).maybeSingle();
    if (own.error) throw new PushError("retryable");
    if (!own.data) throw new PushError("forbidden");
    return;
  }
  const link = await db.from("family_users").select("id, role, family_member_id").eq("family_id", familyId).eq("user_id", userId).maybeSingle();
  if (link.error) throw new PushError("retryable");
  if (!link.data) throw new PushError("forbidden");
  const family = await db.from("families").select("timesheets_enabled").eq("id", familyId).maybeSingle();
  if (family.error) throw new PushError("retryable");
  if (!hasFeature("timesheets", { familyId }) || family.data?.timesheets_enabled !== true) throw new PushError("forbidden");
  if (link.data.role === "owner") return;
  if (!(await hasCaregiverProfile(db, link.data, familyId)) || !link.data.family_member_id) throw new PushError("forbidden");
  const member = await db.from("family_members").select("role, active, removed_at, timesheets_enabled")
    .eq("id", link.data.family_member_id).eq("family_id", familyId).maybeSingle();
  if (member.error) throw new PushError("retryable");
  const m = member.data;
  if (!m || m.role !== "caregiver" || !m.active || m.removed_at || m.timesheets_enabled !== true) throw new PushError("forbidden");
}

async function hasCaregiverProfile(db: AnyDb, link: { id: string; role: string }, familyId: string) {
  if (link.role !== "viewer" || !link.id) return false;
  const profile = await db.from("babysitter_access_profiles").select("family_user_id").eq("family_user_id", link.id).eq("family_id", familyId).maybeSingle();
  return !profile.error && !!profile.data;
}

export interface PushCaller {
  /** From the verified sign-in token only; never from the request body. */
  userId: string;
  sessionId: string | undefined;
}

export async function registerIosPushDevice(caller: PushCaller, input: RegisterIosPushInput, deps: PushDeps = {}) {
  const config = iosRegistrationConfig(deps.env);
  if (!config) throw new PushError("retryable"); // push is off: no device token is stored
  if (!caller.sessionId || !UUID.test(caller.sessionId)) throw new PushError("unauthenticated");
  if (!allowsRegistration(config, caller.userId)) throw new PushError("forbidden");
  if (config.fixture && config.fixture.family !== input.familyId) throw new PushError("forbidden");
  if (input.environment !== config.environment) throw new PushError("conflict");
  const db = await database(deps);
  const modern = reviewPushEnabled(caller.userId, deps.env);
  if (!modern && input.routing && !input.routing.alerts) throw new PushError("forbidden");
  try {
    await assertPushScope(db, caller.userId, input.familyId);
  } catch (error) {
    if (!modern || !input.routing || !(error instanceof PushError) || error.code !== "forbidden") throw error;
    // The registration RPC also validates the account, session and actual
    // household role. Schedule-only editors must not acquire Timesheet access.
    if (!input.routing.badges && !(input.routing.alerts && await schedulePushWanted(db, caller.userId, input.familyId))) throw error;
  }
  // Never enroll or rotate an unapproved token during the delivery window.
  const policy = config.qa;
  if (policy && (policy.family !== input.familyId || policy.devices[input.bindingId]?.user !== caller.userId)) {
    throw new PushError("forbidden");
  }
  const { data, error } = await db.rpc(policy ? "renew_ios_push_sandbox" : modern ? "register_review_device" : "register_ios_push_device", {
    ...(modern ? { _alerts: input.routing?.alerts ?? true, _badges: input.routing?.badges ?? false,
      _capable: !!input.routing } : {}),
    _user: caller.userId, _session: caller.sessionId, _binding: input.bindingId, _environment: input.environment,
    _family: input.familyId,
    ...(policy ? { _policy: policy } : { _ciphertext: await encryptPushToken(input.token, config.encryptionKey) }),
    _hmac: await pushTokenHmac(input.environment, input.token, config.hmacKey),
  });
  if (error) throw rpcFailure(error.message);
  const revision = Number((data as { revision?: unknown } | null)?.revision);
  if (!Number.isSafeInteger(revision)) throw new PushError("retryable");
  return { bindingId: input.bindingId, revision };
}

/** Works whether or not delivery is enabled, so an opt-out is always honoured. */
export async function revokeIosPushDevice(caller: PushCaller, bindingId: string, deps: PushDeps = {}) {
  if (!caller.sessionId || !UUID.test(caller.sessionId)) throw new PushError("unauthenticated");
  const db = await database(deps);
  const { error } = await db.rpc("revoke_ios_push_device", { _user: caller.userId, _session: caller.sessionId, _binding: bindingId });
  if (error) throw rpcFailure(error.message);
  return { ok: true as const };
}

/* -------------------------------------------------------------------- APNs */

let cachedProviderToken: { id: string; token: string; issuedAt: number } | null = null;
const PROVIDER_TOKEN_TTL_MS = 30 * 60_000;

/** Apple ES256 provider token, reused for 30 minutes (Apple accepts 20 to 60). */
export async function apnsProviderToken(config: PushConfig, nowMs: number): Promise<string> {
  const id = `${config.environment}:${config.teamId}:${config.keyId}:${config.privateKeyP8}`;
  if (cachedProviderToken && cachedProviderToken.id === id && nowMs - cachedProviderToken.issuedAt < PROVIDER_TOKEN_TTL_MS && nowMs >= cachedProviderToken.issuedAt) {
    return cachedProviderToken.token;
  }
  const der = decodeBase64(config.privateKeyP8.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "").replace(/\s+/g, ""));
  if (!der) throw new Error("unreadable signing key");
  const key = await crypto.subtle.importKey("pkcs8", buffer(der), { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const head = b64url(utf8(JSON.stringify({ alg: "ES256", kid: config.keyId })));
  const body = b64url(utf8(JSON.stringify({ iss: config.teamId, iat: Math.floor(nowMs / 1000) })));
  const signature = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, buffer(utf8(`${head}.${body}`))));
  const token = `${head}.${body}.${b64url(signature)}`;
  cachedProviderToken = { id, token, issuedAt: nowMs };
  return token;
}
export function resetApnsProviderTokenCache() {
  cachedProviderToken = null;
}

export type ApnsResult =
  | { outcome: "sent"; apnsId: string | null }
  | { outcome: "retry"; code: string }
  | { outcome: "invalid_token"; code: string }
  | { outcome: "unregistered"; code: string; invalidatedAt: string | null }
  | { outcome: "failed"; code: string };

const reasonCode = (reason: unknown) => (typeof reason === "string" && /^[A-Za-z]{1,40}$/.test(reason) ? reason : "Unknown");

/** Maps an APNs response. 200 means accepted by Apple, not delivered to the device. */
export function interpretApnsResponse(status: number, apnsId: string | null, bodyText: string): ApnsResult {
  if (status === 200) return { outcome: "sent", apnsId: apnsId && /^[0-9A-Fa-f-]{1,64}$/.test(apnsId) ? apnsId : null };
  let body: { reason?: unknown; timestamp?: unknown } = {};
  try {
    body = JSON.parse(bodyText) as typeof body;
  } catch {
    body = {};
  }
  const code = reasonCode(body.reason);
  if (status === 410) {
    const ms = typeof body.timestamp === "number" && Number.isFinite(body.timestamp) ? body.timestamp : null;
    return { outcome: "unregistered", code, invalidatedAt: ms === null ? null : new Date(ms).toISOString() };
  }
  if (status === 400 && (code === "BadDeviceToken" || code === "DeviceTokenNotForTopic")) return { outcome: "invalid_token", code };
  if (status === 429 || status >= 500) return { outcome: "retry", code: `http_${status}` };
  // Credential, topic and request problems: reported by name only, never retried elsewhere.
  return { outcome: "failed", code: `config_${code}` };
}

async function sendToApns(config: PushConfig, deviceToken: string, binding: string, expiresAtMs: number, deps: PushDeps, delivery?: ReviewDelivery): Promise<ApnsResult> {
  const now = (deps.now ?? Date.now)();
  if (config.environment !== "production" && config.environment !== "sandbox") return { outcome: "failed", code: "environment_mismatch" };
  const host = config.environment === "production" ? "api.push.apple.com" : "api.sandbox.push.apple.com";
  const send: FetchLike = deps.fetch ?? (config.transport === "cloudflare-fetch" ? (url, init) => postPushFetch(config.environment, url, init) : postPushHttp2);
  let response: Awaited<ReturnType<FetchLike>>;
  try {
    response = await send(`https://${host}/3/device/${deviceToken}`, {
      method: "POST",
      headers: {
        authorization: `bearer ${await apnsProviderToken(config, now)}`,
        "apns-topic": IOS_PUSH_TOPIC,
        "apns-push-type": "alert",
        "apns-priority": "10",
        "apns-expiration": delivery && "badge" in delivery ? "0" : String(Math.floor(expiresAtMs / 1000)),
        ...(delivery && "badge" in delivery ? {
          "apns-collapse-id": "ofc-review-badge",
        } : delivery ? { "apns-collapse-id": delivery.notice } : {}),
        "content-type": "application/json",
      },
      body: JSON.stringify(delivery ? reviewPushPayload(binding, delivery) : iosPushPayload(binding)),
    });
  } catch {
    return { outcome: "retry", code: "network" };
  }
  const result = interpretApnsResponse(response.status, response.headers.get("apns-id"), await response.text().catch(() => ""));
  if (result.outcome === "failed" && result.code === "config_ExpiredProviderToken") resetApnsProviderTokenCache();
  return result;
}

/* --------------------------------------------------------------- delivery */

interface Claim {
  device_revision: number; id: string; lease_token: string; binding_id: string; environment: string; token_ciphertext: string;
  family_id: string | null; kind: IosPushKind; version_key: string; recipient_user_id: string;
  timesheet_id: string | null; attempt_count: number; expires_at: string;
}

/**
 * Re-decides, from current data, whether this exact notification should still go to this
 * user: household Timesheets on, the recipient's own Push choice for this event, the timesheet still
 * in the state that caused it, and the recipient still the owner or the assigned caregiver.
 */
export async function timesheetPushStillEligible(db: AnyDb, claim: Pick<Claim, "family_id" | "kind" | "version_key" | "recipient_user_id" | "timesheet_id">): Promise<boolean> {
  const familyId = claim.family_id;
  if (!familyId || !claim.timesheet_id || !hasFeature("timesheets", { familyId })) return false;
  const [family, sheet, link] = await Promise.all([
    db.from("families").select("timesheets_enabled").eq("id", familyId).maybeSingle(),
    db.from("timesheets").select("id, family_id, family_member_id, status, submitted_at, reviewed_at").eq("id", claim.timesheet_id).maybeSingle(),
    db.from("family_users").select("id, role, family_member_id").eq("family_id", familyId).eq("user_id", claim.recipient_user_id).maybeSingle(),
  ]);
  if (family.error || sheet.error || link.error) return false;
  if (family.data?.timesheets_enabled !== true) return false;
  const t = sheet.data;
  if (!t || t.family_id !== familyId || !link.data) return false;
  // A sheet reviewed before is a resubmission; unreadable choices fail closed.
  const event = claim.kind === "submitted" ? (t.reviewed_at ? "resubmitted" : "submitted") : claim.kind;
  const pref = await resolveTimesheetPrefs(db, familyId, claim.recipient_user_id, [event]).catch(() => null);
  if (!pref?.[event]?.push) return false;

  if (claim.kind === "submitted") {
    return link.data.role === "owner" && t.status === "submitted" && claim.version_key === `${t.id}:${t.submitted_at}`;
  }
  if (link.data.family_member_id !== t.family_member_id || !(await hasCaregiverProfile(db, link.data, familyId))) return false;
  const member = await db.from("family_members").select("role, active, removed_at, timesheets_enabled").eq("id", t.family_member_id).eq("family_id", familyId).maybeSingle();
  const m = member.data;
  if (member.error || !m || m.role !== "caregiver" || !m.active || m.removed_at || m.timesheets_enabled !== true) return false;
  if (claim.kind === "approved") return t.status === "approved" && claim.version_key === `${t.id}:${t.reviewed_at}`;
  if (claim.kind === "correction") return t.status === "needs_correction" && claim.version_key === `${t.id}:${t.reviewed_at}`;
  if (claim.kind === "ready") return t.status === "draft" && claim.version_key === t.id;
  return (t.status === "draft" && claim.version_key === `ready:${t.id}`) ||
    (t.status === "needs_correction" && claim.version_key === `correction:${t.id}:${t.reviewed_at}`);
}

type ReviewClaim = Omit<Claim, "kind"> & { kind: ReviewPushKind };
function isReviewClaim(c: Claim | ReviewClaim): c is ReviewClaim {
  return c.kind === "review_badge" || c.kind === "schedule_review" || c.kind === "schedule_published";
}

// Server-only pilot. Missing, malformed or expanded lists disable both new channels.
function reviewAccounts(env: Env = process.env): string[] {
  if (!scheduleAgreementsEnabled || env["IOS_REVIEW_PUSH_ENABLED"] !== "true") return [];
  const ids = env["IOS_REVIEW_PUSH_QA_USER_IDS"]?.toLowerCase().split(",") ?? [];
  if (!ids.length || ids.length > 2 || new Set(ids).size !== ids.length ||
      !ids.every(id => id.length === 36 && QA_UUID.test(id))) return [];
  const config = iosPushConfig(env);
  return config && !config.qa && env["IOS_PUSH_REGISTRATION_MODE"] === "live" ? ids : [];
}

export function reviewPushEnabled(userId: string, env: Env = process.env) {
  return reviewAccounts(env).includes(userId.toLowerCase());
}

export async function schedulePushWanted(db: AnyDb, user: string, family: string | null) {
  const r = await db.rpc("schedule_push_wanted", { _user: user, _family: family });
  if (r.error || typeof r.data !== "boolean") throw new PushError("retryable");
  return r.data;
}

// A committed change must never fail or change its outcome because APNs is unavailable.
export async function refreshReviewPushes(family: string | null, deps: PushDeps = {}) {
  if (!reviewAccounts(deps.env).length) return;
  try {
    const db = await database(deps);
    const config = iosPushConfig(deps.env);
    if (!config) return;
    await apnsProviderToken(config, (deps.now ?? Date.now)());
    const queued = await db.rpc("refresh_review_pushes", { _qa_users: reviewAccounts(deps.env), _family: family, _schedule: true, _badges: true });
    if (queued.error) throw new Error();
    if (queued.data || family === null) await deliverPendingIosPushes({ ...deps, db });
  } catch {
    // The scheduler records recovery failures. Never fail a user mutation.
    if (family === null) throw Error("Review push recovery unavailable");
    console.error("[ios-push] review reconciliation deferred");
  }
}

const MAX_PASSES = 3;

/** Sends everything due. Bounded: at most three passes with short jittered waits in between. */
export async function deliverPendingIosPushes(deps: PushDeps = {}): Promise<{ sent: number; failed: number }> {
  const totals = { sent: 0, failed: 0 };
  const config = iosPushConfig(deps.env);
  if (!config) return totals;
  try { await apnsProviderToken(config, (deps.now ?? Date.now)()); } catch { return totals; }
  const policy = config.qa;
  const stillAuthorized = () => {
    const current = iosPushConfig(deps.env);
    return current && current.environment === config.environment && current.transport === config.transport &&
      current.teamId === config.teamId && current.keyId === config.keyId && current.privateKeyP8 === config.privateKeyP8 &&
      JSON.stringify(current.qa) === JSON.stringify(policy);
  };
  const db = await database(deps);
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)));
  const random = deps.random ?? Math.random;

  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    if (!stillAuthorized()) break;
    const { data, error } = policy
      ? await db.rpc("claim_ios_push_sandbox", { _policy: policy })
      : await db.rpc("claim_ios_push_deliveries", { _limit: 25, _lease_seconds: 60 });
    if (error) throw new Error("push claim failed");
    const claims = (data ?? []) as (Claim | ReviewClaim)[];
    let waitMs = 0;
    let followUp = false;
    for (const claim of claims) {
      const finish = (outcome: string, extra: { apnsId?: string | null; code?: string; retryAt?: string; invalidatedAt?: string | null } = {}) =>
        db.rpc("complete_ios_push_delivery", {
          _id: claim.id, _lease: claim.lease_token, _outcome: outcome, _apns_id: extra.apnsId ?? null,
          _error_code: extra.code ?? null, _retry_at: extra.retryAt ?? null, _invalidated_at: extra.invalidatedAt ?? null,
        });
      try {
        if (policy && (!qaRecipient(policy, claim.family_id, claim.kind, claim.recipient_user_id) ||
            policy.devices[claim.binding_id]?.user !== claim.recipient_user_id ||
            policy.devices[claim.binding_id]?.revision !== claim.device_revision ||
            claim.environment !== policy.environment)) {
          await finish("cancelled", { code: "qa_denied" });
          continue;
        }
        if (isReviewClaim(claim) ? !reviewPushEnabled(claim.recipient_user_id, deps.env) || !!claim.timesheet_id :
            !(await timesheetPushStillEligible(db, claim))) {
          await finish("cancelled", { code: "no_longer_eligible" });
          continue;
        }
        // Never fall back to the other APNs environment.
        if (claim.environment !== config.environment) {
          await finish("failed", { code: "environment_mismatch" });
          totals.failed += 1;
          continue;
        }
        const token = await decryptPushToken(claim.token_ciphertext, config.encryptionKey);
        // A batch may sit behind other requests while the session, lease or device changes.
        const live = policy
          ? await db.rpc("ios_push_sandbox_lease_live", { _policy: policy, _id: claim.id, _lease: claim.lease_token,
              _binding: claim.binding_id, _revision: claim.device_revision, _recipient: claim.recipient_user_id })
          : await db.rpc("ios_push_lease_live", { _id: claim.id, _lease: claim.lease_token });
        if (live.error || live.data !== true || !stillAuthorized()) {
          await finish("cancelled", { code: "stale_binding" });
          continue;
        }
        let delivery: ReviewDelivery | undefined;
        if (isReviewClaim(claim)) {
          const authorized = await db.rpc("review_push_live", { _id: claim.id, _lease: claim.lease_token });
          const payload = authorized.data;
          if (!authorized.error && payload && stillAuthorized() && reviewPushEnabled(claim.recipient_user_id, deps.env)) {
            if (claim.kind === "review_badge" && Number.isSafeInteger(payload.badge) && payload.badge >= 0)
              delivery = { badge: payload.badge };
            else if (claim.kind !== "review_badge" && payload.notice === claim.version_key && UUID.test(payload.notice))
              delivery = { notice: payload.notice, published: claim.kind === "schedule_published" };
          }
          if (!delivery) {
            await finish("cancelled", { code: "obsolete_review" });
            continue;
          }
        }
        const result = await sendToApns(config, token, claim.binding_id, new Date(claim.expires_at).getTime(), deps, delivery);
        if (result.outcome === "sent") {
          await finish("sent", { apnsId: result.apnsId });
          totals.sent += 1;
        } else if (result.outcome === "retry") {
          const delay = 400 * 2 ** (claim.attempt_count - 1) + Math.floor(random() * 250);
          waitMs = Math.max(waitMs, delay);
          await finish("retry", { code: result.code, retryAt: new Date(now() + delay).toISOString() });
        } else {
          await finish(result.outcome, { code: result.code, invalidatedAt: result.outcome === "unregistered" ? result.invalidatedAt : null });
          totals.failed += 1;
        }
      } catch {
        await finish("failed", { code: "internal" });
        totals.failed += 1;
      } finally {
        // A change during transport was deliberately held behind this lease.
        if (claim.kind === "review_badge" && !policy && stillAuthorized() && reviewPushEnabled(claim.recipient_user_id, deps.env)) {
          const queued = await db.rpc("refresh_review_pushes", {
            _qa_users: [claim.recipient_user_id], _binding: claim.binding_id, _family: null, _schedule: false, _badges: true,
          });
          if (queued.data) followUp = true;
        }
      }
    }
    if (waitMs === 0 && !followUp && claims.length < 25) break;
    if (pass < MAX_PASSES - 1) await sleep(waitMs);
  }
  return totals;
}

/* ---------------------------------------------------------------- triggers */

export interface TimesheetPushEvent {
  kind: IosPushKind;
  versionKey: string;
  timesheet: { id: string; family_id: string; family_member_id: string };
}

/** Recipients by authorized user id only: household owners, or the caregiver linked to the sheet. */
async function recipientsFor(db: AnyDb, event: TimesheetPushEvent): Promise<string[]> {
  const t = event.timesheet;
  const query = db.from("family_users").select("user_id").eq("family_id", t.family_id);
  const { data, error } = await (event.kind === "submitted" ? query.eq("role", "owner") : query.eq("family_member_id", t.family_member_id));
  if (error) return [];
  return [...new Set(((data ?? []) as { user_id: string }[]).map(r => r.user_id))];
}

/**
 * Queue and send a timesheet push. Never throws and never blocks the email path.
 * While push is off this returns before any database access, so no backlog builds up.
 */
export async function pushTimesheetEvent(event: TimesheetPushEvent, deps: PushDeps = {}): Promise<number> {
  try {
    const config = iosPushConfig(deps.env);
    if (!config) return 0;
    const policy = config.qa;
    if (policy && (event.timesheet.family_id !== policy.family ||
        (event.kind !== "submitted" && event.kind !== "approved"))) return 0;
    // A malformed or unusable signing key must not build a backlog.
    await apnsProviderToken(config, (deps.now ?? Date.now)());
    const db = await database(deps);
    let queued = 0;
    for (const userId of await recipientsFor(db, event)) {
      if (policy && !qaRecipient(policy, event.timesheet.family_id, event.kind, userId)) continue;
      const claim = { family_id: event.timesheet.family_id, kind: event.kind, version_key: event.versionKey, recipient_user_id: userId, timesheet_id: event.timesheet.id };
      if (!(await timesheetPushStillEligible(db, claim))) continue;
      const { data, error } = await db.rpc(policy ? "enqueue_ios_push_sandbox" : "enqueue_ios_push", {
        ...(policy ? { _policy: policy } : {}),
        _family: event.timesheet.family_id, _kind: event.kind, _version_key: event.versionKey, _recipient: userId, _timesheet: event.timesheet.id,
      });
      if (!error) queued += Number(data ?? 0);
    }
    if (queued > 0) await deliverPendingIosPushes(deps);
    return queued;
  } catch {
    console.error("[ios-push] timesheet push failed");
    return 0;
  }
}

/** Hourly upkeep: retire devices that lost their session, access or lease, then drain anything due. */
export async function maintainIosPush(deps: PushDeps = {}): Promise<void> {
  try {
    if (!iosRegistrationConfig(deps.env)) return;
    const db = await database(deps);
    await db.rpc("retire_undeliverable_ios_push_devices", {});
    await deliverPendingIosPushes(deps);
  } catch {
    console.error("[ios-push] upkeep failed");
  }
}
