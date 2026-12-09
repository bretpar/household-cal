/**
 * Native Sign in with Apple: server-side authorization-code exchange, encrypted refresh-token
 * storage bound to the verified Apple identity, and token revocation at account deletion.
 * Secrets: APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY (PEM .p8 contents), APPLE_CLIENT_ID
 * (defaults to the iOS bundle id). Gate: APPLE_NATIVE_SIGNIN_ENABLED === "true".
 */
import { createSign } from "node:crypto";

export const APPLE_BUNDLE_ID = "com.ourfamilycalendar.app";
const APPLE_TOKEN_URL = "https://appleid.apple.com/auth/token";
const APPLE_REVOKE_URL = "https://appleid.apple.com/auth/revoke";
export const MAX_REVOKE_ATTEMPTS = 10;

export function isAppleNativeSignInEnabled(): boolean {
  return process.env["APPLE_NATIVE_SIGNIN_ENABLED"] === "true";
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

type Fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json: () => Promise<any> }>;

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

/** Apple subject (sub) of the user's linked Apple identity, or null. */
export async function appleSubjectOf(db: AppleDb, userId: string): Promise<string | null> {
  const { data, error } = await db.auth.admin.getUserById(userId);
  if (error || !data.user) return null;
  const identity = (data.user.identities ?? []).find((i) => i.provider === "apple");
  const sub = identity?.identity_data?.["sub"] ?? identity?.id;
  return typeof sub === "string" && sub ? sub : null;
}

/**
 * Exchanges Apple's one-time authorization code and stores the refresh token encrypted,
 * only when Apple's returned identity matches the caller's linked Apple identity.
 */
export async function storeAppleAuthorization(db: AppleDb, userId: string, code: string, deps: AppleDeps): Promise<{ stored: boolean }> {
  const expected = await appleSubjectOf(db, userId);
  if (!expected) return { stored: false };
  const doFetch = deps.fetch ?? (fetch as unknown as Fetch);
  const res = await doFetch(APPLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form({ client_id: clientId(), client_secret: appleClientSecret(), code, grant_type: "authorization_code" }),
  });
  if (!res.ok) return { stored: false };
  const body = await res.json();
  const refresh = typeof body?.refresh_token === "string" ? body.refresh_token : null;
  const idToken = typeof body?.id_token === "string" ? body.id_token : null;
  if (!refresh || !idToken) return { stored: false };
  // The id_token came straight from Apple over TLS in response to our signed request.
  const claims = decodeJwtPayload(idToken);
  if (claims["sub"] !== expected || claims["aud"] !== clientId()) return { stored: false };
  const { error } = await db.from("apple_auth_tokens").upsert({
    user_id: userId,
    apple_sub: expected,
    encrypted_refresh_token: deps.encrypt(refresh),
    updated_at: new Date().toISOString(),
  });
  if (error) throw new Error("Could not save Apple authorization");
  return { stored: true };
}

async function revokeAtApple(token: string, doFetch: Fetch): Promise<boolean> {
  const res = await doFetch(APPLE_REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: form({ client_id: clientId(), client_secret: appleClientSecret(), token, token_type_hint: "refresh_token" }),
  });
  return res.ok;
}

/**
 * Called after the household deletion committed and before the auth user is removed.
 * Never blocks deletion: a missing token is a no-op; a failed revoke moves the encrypted
 * token into a user-independent retry queue that survives the account's removal.
 */
export async function revokeAppleForDeletion(db: AppleDb, userId: string, deps: AppleDeps): Promise<void> {
  const row = await db.from("apple_auth_tokens").select("encrypted_refresh_token").eq("user_id", userId).maybeSingle();
  if (row.error || !row.data) return;
  const encrypted = row.data.encrypted_refresh_token as string;
  let ok = false;
  try { ok = await revokeAtApple(deps.decrypt(encrypted), deps.fetch ?? (fetch as unknown as Fetch)); }
  catch { ok = false; }
  if (!ok) {
    const queued = await db.from("apple_token_revocations").insert({ encrypted_refresh_token: encrypted, attempts: 1, last_error: "revoke failed" });
    if (queued.error) console.error("[apple] could not queue revocation");
  }
  await db.from("apple_auth_tokens").delete().eq("user_id", userId);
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
