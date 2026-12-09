import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Secure My Account (guest → verified email account, same UUID).
 * Evidence lives only in app_metadata, which only the service role can write:
 *  - ofc_guest: set when the server observes an anonymous account.
 *  - ofc_pending_verification: server-issued six-digit code / link (hashed).
 *  - ofc_email_proof: mailbox ownership proved for one email.
 *  - ofc_verified_at: set only when Auth shows that same proved, confirmed email
 *    on a non-anonymous account. is_anonymous turning false alone never sets it.
 */
const CODE_TTL_MS = 15 * 60 * 1000;
const PROOF_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_ATTEMPTS = 5;
const SITE_URL = "https://ourfamilycalendar.com";

type AuthUser = {
  id: string; email?: string | null; new_email?: string | null; email_confirmed_at?: string | null;
  is_anonymous?: boolean; app_metadata?: Record<string, any>;
};
export type VerificationDb = {
  auth: { admin: {
    getUserById: (id: string) => Promise<{ data: { user: AuthUser | null }; error: unknown }>;
    updateUserById: (id: string, attrs: { app_metadata: Record<string, unknown> }) => Promise<{ error: unknown }>;
  } };
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }>;
};
export type VerificationDeps = { db: VerificationDb; secret?: string; send?: (to: string, data: Record<string, string>) => Promise<boolean>; now?: () => number };

export class VerificationError extends Error {}

function secretOf(deps: VerificationDeps) {
  const s = deps.secret ?? process.env["ACCOUNT_VERIFICATION_SECRET"];
  if (!s) throw new VerificationError("Account verification is not configured yet.");
  return s;
}
const mac = (secret: string, payload: string) => createHmac("sha256", `ofc-verify:${secret}`).update(payload).digest("base64url");
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
export const normalizeEmail = (e: string) => String(e ?? "").trim().toLowerCase();

async function loadUser(db: VerificationDb, userId: string): Promise<AuthUser> {
  const { data, error } = await db.auth.admin.getUserById(userId);
  if (error || !data.user) throw new VerificationError("Could not verify account status. Please try again.");
  return data.user;
}
async function writeMeta(db: VerificationDb, user: AuthUser, patch: Record<string, unknown>) {
  const { error } = await db.auth.admin.updateUserById(user.id, { app_metadata: { ...(user.app_metadata ?? {}), ...patch } });
  if (error) throw new VerificationError("Could not save your progress. Please try again.");
}

/** Server-decided guest status. Fails closed. Marks anonymous accounts as guests. */
export function guestStateOf(user: AuthUser) {
  const meta = user.app_metadata ?? {};
  const guest = user.is_anonymous === true || (meta["ofc_guest"] === true && !meta["ofc_verified_at"]);
  return { guest, needsMark: user.is_anonymous === true && meta["ofc_guest"] !== true };
}
export async function resolveGuest(db: VerificationDb, userId: string): Promise<boolean> {
  const user = await loadUser(db, userId);
  const { guest, needsMark } = guestStateOf(user);
  if (needsMark) await writeMeta(db, user, { ofc_guest: true });
  return guest;
}

export async function verificationStatus(db: VerificationDb, userId: string) {
  const user = await loadUser(db, userId);
  const meta = user.app_metadata ?? {};
  const { guest } = guestStateOf(user);
  const pending = meta["ofc_pending_verification"] as { email?: string; expires_at?: number } | undefined;
  const proof = meta["ofc_email_proof"] as { email?: string } | undefined;
  return {
    verified: !guest,
    pendingEmail: pending?.email ?? null,
    provedEmail: proof?.email ?? null,
    hasPassword: false as boolean, // presentation hint only
  };
}

export async function startVerification(deps: VerificationDeps, userId: string, rawEmail: string) {
  const email = normalizeEmail(rawEmail);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) || email.length > 254) throw new VerificationError("Enter a valid email address.");
  const secret = secretOf(deps);
  const user = await loadUser(deps.db, userId);
  if (!guestStateOf(user).guest || user.is_anonymous !== true) throw new VerificationError("This account is already secured.");
  const { createHash } = await import("node:crypto");
  const recipient = createHash("sha256").update(email).digest("hex");
  for (const [bucket, max, window] of [[`verify-user:${userId}`, 5, 3600], [`verify-recipient:${recipient}`, 5, 86400]] as const) {
    const { data, error } = await deps.db.rpc("consume_auth_lookup", { _bucket: bucket, _max: max, _window_seconds: window });
    if (error || data !== true) throw new VerificationError("Too many codes requested. Please wait a while and try again.");
  }
  const now = (deps.now ?? Date.now)();
  const nonce = randomBytes(16).toString("base64url");
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await writeMeta(deps.db, user, {
    ofc_guest: true,
    ofc_email_proof: null,
    ofc_pending_verification: { email, nonce, code_hash: mac(secret, `${userId}.${nonce}.code.${code}`), expires_at: now + CODE_TTL_MS, attempts: 0 },
  });
  const token = `${nonce}.${mac(secret, `${userId}.${nonce}.link.${email}`)}`;
  const send = deps.send ?? (async (to, data) => {
    const { sendTemplateEmail } = await import("@/lib/email-templates/send-email");
    return (await sendTemplateEmail("account-verification", to, { idempotencyKey: `account-verification-${userId}-${nonce}`, templateData: data })).sent;
  });
  const sent = await send(email, { code, verifyUrl: `${SITE_URL}/secure-account?token=${encodeURIComponent(token)}` });
  if (!sent) throw new VerificationError("We couldn't send the code. Please try again.");
  return { email, expiresAt: now + CODE_TTL_MS };
}

/** Proves mailbox ownership with the code or the link token. */
export async function proveEmail(deps: VerificationDeps, userId: string, input: { code?: string | undefined; token?: string | undefined }) {
  const secret = secretOf(deps);
  const user = await loadUser(deps.db, userId);
  const pending = user.app_metadata?.["ofc_pending_verification"] as
    | { email: string; nonce: string; code_hash: string; expires_at: number; attempts: number } | undefined;
  const now = (deps.now ?? Date.now)();
  if (!pending || user.is_anonymous !== true) throw new VerificationError("Start again by requesting a new code.");
  if (pending.expires_at < now) throw new VerificationError("That code has expired. Request a new one.");
  if (pending.attempts >= MAX_ATTEMPTS) throw new VerificationError("Too many attempts. Request a new code.");
  let ok = false;
  if (input.code) ok = same(mac(secret, `${userId}.${pending.nonce}.code.${String(input.code).trim()}`), pending.code_hash);
  else if (input.token) {
    const [nonce, sig] = String(input.token).split(".");
    ok = nonce === pending.nonce && same(mac(secret, `${userId}.${nonce}.link.${pending.email}`), sig ?? "");
  }
  if (!ok) {
    await writeMeta(deps.db, user, { ofc_pending_verification: { ...pending, attempts: pending.attempts + 1 } });
    throw new VerificationError("That code isn't right. Check the email and try again.");
  }
  await writeMeta(deps.db, user, { ofc_pending_verification: null, ofc_email_proof: { email: pending.email, nonce: pending.nonce, proved_at: now } });
  return { email: pending.email };
}

/** Marks verified only when Auth shows the proved email, confirmed, on a non-anonymous account. */
export async function finalizeVerification(deps: VerificationDeps, userId: string) {
  const user = await loadUser(deps.db, userId);
  const meta = user.app_metadata ?? {};
  if (meta["ofc_verified_at"]) return { verified: true, awaitingConfirmation: false };
  const proof = meta["ofc_email_proof"] as { email: string; proved_at: number } | undefined;
  const now = (deps.now ?? Date.now)();
  if (!proof || proof.proved_at + PROOF_TTL_MS < now) throw new VerificationError("Verify your email again to continue.");
  const matches = normalizeEmail(user.email ?? "") === proof.email && !!user.email_confirmed_at && !user.new_email && user.is_anonymous === false;
  if (!matches) return { verified: false, awaitingConfirmation: normalizeEmail(user.new_email ?? "") === proof.email };
  await writeMeta(deps.db, user, { ofc_guest: true, ofc_email_proof: null, ofc_verified_at: new Date(now).toISOString(), ofc_verified_method: "email_code" });
  return { verified: true, awaitingConfirmation: false };
}

export async function cancelVerification(db: VerificationDb, userId: string) {
  const user = await loadUser(db, userId);
  if (user.app_metadata?.["ofc_verified_at"]) return;
  await writeMeta(db, user, { ofc_pending_verification: null, ofc_email_proof: null });
}
