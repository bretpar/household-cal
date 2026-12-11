/**
 * Native Sign in with Apple: durable authorization-code exchange, encrypted
 * refresh-token storage bound to the verified Apple identity, and revocation
 * at account deletion. No credential is discarded when its retry cannot be saved.
 *
 * Secrets: APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY (PEM .p8 contents),
 * APPLE_CLIENT_ID (defaults to the iOS bundle id), APP_USER_CONNECTION_KEY_SECRET.
 * Gate: APPLE_NATIVE_SIGNIN_ENABLED === "true".
 */
import { createSign } from "node:crypto";

export const APPLE_BUNDLE_ID = "com.ourfamilycalendar.app";
const APPLE_TOKEN_URL = "https://appleid.apple.com/auth/token";
const APPLE_REVOKE_URL = "https://appleid.apple.com/auth/revoke";
export const MAX_REVOKE_ATTEMPTS = 10;
const MAX_AUTHORIZATION_ATTEMPTS = 5;
export const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
const AUTHORIZATION_RETRY_GAP_MS = 30_000;
const FRESH_AUTHORIZATION_REQUIRED = "fresh_authorization_required";
export type AppleAuthorizationResult = { stored: boolean; fresh_authorization_required?: boolean };

export function isAppleNativeSignInEnabled(): boolean {
  return process.env["APPLE_NATIVE_SIGNIN_ENABLED"] === "true";
}

export function isAppleNativeSignInConfigured(): boolean {
  return Boolean(
    process.env["APPLE_TEAM_ID"] &&
    process.env["APPLE_KEY_ID"] &&
    process.env["APPLE_PRIVATE_KEY"] &&
    process.env["APP_USER_CONNECTION_KEY_SECRET"] &&
    clientId() === APPLE_BUNDLE_ID
  );
}

function clientId(): string {
  return process.env["APPLE_CLIENT_ID"] || APPLE_BUNDLE_ID;
}

function b64url(input: Buffer | string): string {
  return Buffer.from(input).toString("base64url");
}

/** ES256 client secret, valid 5 minutes, signed with the Apple private key held only on the server. */
export function appleClientSecret(now = Math.floor(Date.now() / 1000)): string {
  const team = process.env["APPLE_TEAM_ID"];
  const kid = process.env["APPLE_KEY_ID"];
  const pem = process.env["APPLE_PRIVATE_KEY"];
  if (!team || !kid || !pem) throw new Error("Apple credentials are not configured");
  const header = b64url(JSON.stringify({ alg: "ES256", kid }));
  const payload = b64url(JSON.stringify({ iss: team, iat: now, exp: now + 300, aud: "https://appleid.apple.com", sub: clientId() }));
  const signer = createSign("SHA256");
  signer.update(`${header}.${payload}`);
  const sig = signer.sign({ key: pem.replace(/\\n/g, "\n"), dsaEncoding: "ieee-p1363" });
  return `${header}.${payload}.${b64url(sig)}`;
}

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

function form(data: Record<string, string>): string {
  return new URLSearchParams(data).toString();
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const part = token.split(".")[1];
  if (!part) throw new Error("Malformed Apple token");
  return JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
}

export type AppleDb = {
  auth: { admin: { getUserById: (id: string) => Promise<{ data: { user: { identities?: { provider: string; id?: string; identity_data?: Record<string, unknown> }[] } | null }; error: unknown }> } };
  from: (t: string) => any;
};

export type AppleDeps = { fetch?: Fetch; encrypt: (s: string) => string; decrypt: (s: string) => string };
export type AppleRevocationResult = { manual_revocation_required: boolean };

/** Apple subject (sub) of the user's linked Apple identity, or null. */
export async function appleSubjectOf(db: AppleDb, userId: string): Promise<string | null> {
  const { data, error } = await db.auth.admin.getUserById(userId);
  if (error || !data.user) return null;
  const identity = (data.user.identities ?? []).find((i) => i.provider === "apple");
  const sub = identity?.identity_data?.["sub"] ?? identity?.id;
  return typeof sub === "string" && sub ? sub : null;
}

type AuthorizationRow = { apple_sub: string; encrypted_code: string; expires_at: string; attempts: number; last_error: string | null; created_at: string; updated_at: string };

async function recordAuthorizationFailure(db: AppleDb, userId: string, row: AuthorizationRow, message: string): Promise<void> {
  const result = await db.from("apple_authorization_codes").update({
    last_error: message.slice(0, 120), updated_at: new Date().toISOString(),
  }).eq("user_id", userId).eq("encrypted_code", row.encrypted_code).eq("attempts", row.attempts + 1);
  if (result.error) throw new Error("Could not record Apple authorization retry");
}

/** Claims a code before exchange; failures never erase its durable copy or renew its expiry. */
async function exchangeStoredAppleAuthorization(db: AppleDb, userId: string, deps: AppleDeps): Promise<AppleAuthorizationResult> {
  const stored = await db.from("apple_authorization_codes").select("apple_sub, encrypted_code, expires_at, attempts, last_error, created_at, updated_at").eq("user_id", userId).maybeSingle();
  if (stored.error) throw new Error("Could not read Apple authorization");
  const row = stored.data as AuthorizationRow | null;
  if (!row) return { stored: false };

  // A saved token is already durable even if deleting the old code failed.
  const existing = await db.from("apple_auth_tokens").select("user_id").eq("user_id", userId).maybeSingle();
  if (existing.error) throw new Error("Could not check Apple authorization");
  if (existing.data) {
    await db.from("apple_authorization_codes").delete().eq("user_id", userId).eq("encrypted_code", row.encrypted_code);
    return { stored: true };
  }
  // Also cap older ten-minute rows; an old/reused creation timestamp fails safely to a fresh sheet.
  const expires = Math.min(Date.parse(row.expires_at), Date.parse(row.created_at) + AUTHORIZATION_CODE_TTL_MS);
  if (!Number.isFinite(expires) || row.last_error === FRESH_AUTHORIZATION_REQUIRED || expires <= Date.now() || row.attempts >= MAX_AUTHORIZATION_ATTEMPTS) {
    return { stored: false, fresh_authorization_required: true };
  }
  if (row.attempts > 0 && Date.parse(row.updated_at) > Date.now() - AUTHORIZATION_RETRY_GAP_MS) return { stored: false };
  // Compare-and-set prevents simultaneous sign-in/scheduler requests consuming the same code.
  const claim = await db.from("apple_authorization_codes").update({ attempts: row.attempts + 1, last_error: "exchange_in_progress", updated_at: new Date().toISOString() })
    .eq("user_id", userId).eq("encrypted_code", row.encrypted_code).eq("attempts", row.attempts).eq("updated_at", row.updated_at).select("user_id").maybeSingle();
  if (claim.error) throw new Error("Could not claim Apple authorization");
  if (!claim.data) return { stored: false };

  let res: Awaited<ReturnType<Fetch>>;
  try {
    res = await (deps.fetch ?? (fetch as unknown as Fetch))(APPLE_TOKEN_URL, {
      method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
      signal: AbortSignal.timeout(Math.min(2000, expires - Date.now())),
      body: form({ client_id: clientId(), client_secret: appleClientSecret(), code: deps.decrypt(row.encrypted_code), grant_type: "authorization_code" }),
    });
  } catch {
    await recordAuthorizationFailure(db, userId, row, "exchange failed");
    return { stored: false };
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    const fresh = body?.error === "invalid_grant";
    await recordAuthorizationFailure(db, userId, row, fresh ? FRESH_AUTHORIZATION_REQUIRED : "exchange refused");
    return { stored: false, ...(fresh ? { fresh_authorization_required: true } : {}) };
  }
  const refresh = typeof body?.refresh_token === "string" ? body.refresh_token : null;
  const idToken = typeof body?.id_token === "string" ? body.id_token : null;
  // A successful exchange consumes the code. Any failure from here needs a fresh Apple sheet,
  // not another exchange of that code, even if recording that fact also fails.
  try {
    if (!refresh || !idToken) throw new Error("Apple token missing");
    const claims = decodeJwtPayload(idToken);
    if (claims["sub"] !== row.apple_sub || claims["aud"] !== clientId()) throw new Error("Apple identity mismatch");
    const saved = await db.from("apple_auth_tokens").upsert({
      user_id: userId, apple_sub: row.apple_sub, encrypted_refresh_token: deps.encrypt(refresh), updated_at: new Date().toISOString(),
    });
    if (saved.error) throw new Error("Could not save Apple authorization");
  } catch {
    await recordAuthorizationFailure(db, userId, row, FRESH_AUTHORIZATION_REQUIRED).catch(() => undefined);
    return { stored: false, fresh_authorization_required: true };
  }
  await db.from("apple_authorization_codes").delete().eq("user_id", userId).eq("encrypted_code", row.encrypted_code);
  return { stored: true };
}

/** Repeated delivery of the same code must not reset its original five-minute window. */
export async function storeAppleAuthorization(db: AppleDb, userId: string, code: string, deps: AppleDeps): Promise<AppleAuthorizationResult> {
  const expected = await appleSubjectOf(db, userId);
  if (!expected) return { stored: false };
  const prior = await db.from("apple_authorization_codes").select("encrypted_code").eq("user_id", userId).maybeSingle();
  if (prior.error) throw new Error("Could not read Apple authorization code");
  if (!prior.data || deps.decrypt(prior.data.encrypted_code) !== code) {
    const now = new Date();
    const payload = { user_id: userId, apple_sub: expected, encrypted_code: deps.encrypt(code), expires_at: new Date(now.getTime() + AUTHORIZATION_CODE_TTL_MS).toISOString(), attempts: 0, last_error: null, created_at: now.toISOString(), updated_at: now.toISOString() };
    const saved = prior.data
      ? await db.from("apple_authorization_codes").update(payload).eq("user_id", userId).eq("encrypted_code", prior.data.encrypted_code)
      : await db.from("apple_authorization_codes").insert(payload);
    if (saved.error) throw new Error("Could not save Apple authorization code");
  }
  return exchangeStoredAppleAuthorization(db, userId, deps);
}

/** Dedicated minute cadence; no exchange after expiry, exhaustion or a consumed-code failure. */
export async function retryAppleAuthorizations(db: AppleDb, deps: AppleDeps): Promise<{ stored: number; failed: number }> {
  const { data, error } = await db.from("apple_authorization_codes").select("user_id")
    .gt("expires_at", new Date().toISOString()).lt("attempts", MAX_AUTHORIZATION_ATTEMPTS)
    .gt("created_at", new Date(Date.now() - AUTHORIZATION_CODE_TTL_MS).toISOString())
    .lt("updated_at", new Date(Date.now() - AUTHORIZATION_RETRY_GAP_MS).toISOString())
    .or(`last_error.is.null,last_error.neq.${FRESH_AUTHORIZATION_REQUIRED}`).order("expires_at").limit(10);
  if (error) throw new Error("Could not load Apple authorization retries");
  let stored = 0, failed = 0;
  for (const row of (data ?? []) as { user_id: string }[]) {
    try {
      if ((await exchangeStoredAppleAuthorization(db, row.user_id, deps)).stored) stored += 1;
      else failed += 1;
    } catch { failed += 1; }
  }
  return { stored, failed };
}

async function revokeAtApple(token: string, doFetch: Fetch): Promise<boolean> {
  const res = await doFetch(APPLE_REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form({ client_id: clientId(), client_secret: appleClientSecret(), token, token_type_hint: "refresh_token" }),
  });
  return res.ok;
}

async function assertDeletionAttempt(db: AppleDb, userId: string, attemptId: string): Promise<void> {
  const job = await db.from("account_deletion_jobs").select("status, attempt_id").eq("user_id", userId).maybeSingle();
  if (job.error || job.data?.status !== "data_removed" || job.data?.attempt_id !== attemptId) {
    throw new Error("Account deletion attempt is not committed");
  }
}

/**
 * Runs only for the committed deletion attempt. If Apple refuses and the retry
 * queue cannot save the encrypted credential, this throws and leaves the token
 * intact so final Auth deletion cannot cascade away the only retryable copy.
 */
export async function revokeAppleForDeletion(db: AppleDb, userId: string, attemptId: string, deps: AppleDeps): Promise<AppleRevocationResult> {
  await assertDeletionAttempt(db, userId, attemptId);
  const row = await db.from("apple_auth_tokens").select("encrypted_refresh_token").eq("user_id", userId).maybeSingle();
  if (row.error) throw new Error("Could not read Apple authorization");
  if (!row.data) {
    // Apple documents manual revocation under iPhone Settings → Apple Account → Sign in with Apple.
    return { manual_revocation_required: Boolean(await appleSubjectOf(db, userId)) };
  }
  const encrypted = row.data.encrypted_refresh_token as string;
  let ok = false;
  try {
    await assertDeletionAttempt(db, userId, attemptId);
    ok = await revokeAtApple(deps.decrypt(encrypted), deps.fetch ?? (fetch as unknown as Fetch));
  } catch (error) {
    if (error instanceof Error && error.message === "Account deletion attempt is not committed") throw error;
    ok = false;
  }
  if (!ok) {
    await assertDeletionAttempt(db, userId, attemptId);
    const queued = await db.from("apple_token_revocations").insert({ encrypted_refresh_token: encrypted, attempts: 1, last_error: "revoke failed" });
    if (queued.error) throw new Error("Could not save Apple revocation for retry");
  }
  await assertDeletionAttempt(db, userId, attemptId);
  await db.from("apple_auth_tokens").delete().eq("user_id", userId);
  return { manual_revocation_required: false };
}

/** Scheduled retry of queued revocations; gives up after MAX_REVOKE_ATTEMPTS. */
export async function retryAppleRevocations(db: AppleDb, deps: AppleDeps): Promise<{ revoked: number; failed: number }> {
  const { data, error } = await db.from("apple_token_revocations").select("id, encrypted_refresh_token, attempts").lt("attempts", MAX_REVOKE_ATTEMPTS).limit(25);
  if (error || !data) return { revoked: 0, failed: 0 };
  let revoked = 0, failed = 0;
  for (const job of data as { id: string; encrypted_refresh_token: string; attempts: number }[]) {
    let ok = false;
    try { ok = await revokeAtApple(deps.decrypt(job.encrypted_refresh_token), deps.fetch ?? (fetch as unknown as Fetch)); }
    catch { ok = false; }
    if (ok) { revoked += 1; await db.from("apple_token_revocations").delete().eq("id", job.id); }
    else { failed += 1; await db.from("apple_token_revocations").update({ attempts: job.attempts + 1, last_error: "revoke failed" }).eq("id", job.id); }
  }
  return { revoked, failed };
}
