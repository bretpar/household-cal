/**
 * Deferred-verification (guest) access, Phase 1.
 * Server-only: the gate and guest status are decided here, never by the client.
 * Guest status = Auth's own is_anonymous on the verified user (re-read with the
 * service client), never profile metadata, email_confirmed_at or role.
 */
export const GUEST_HOUSEHOLD_LIMIT = 1;

/** Disabled unless the server runtime sets GUEST_ONBOARDING_ENABLED=true. */
export function isGuestOnboardingEnabled(): boolean {
  return process.env["GUEST_ONBOARDING_ENABLED"] === "true";
}

/** Publishable CAPTCHA site key (Turnstile/hCaptcha), required before activation. */
export function guestCaptchaSiteKey(): string | null {
  return process.env["GUEST_CAPTCHA_SITE_KEY"]?.trim() || null;
}

type AdminLike = { auth: { admin: { getUserById: (id: string) => Promise<{ data: { user: { is_anonymous?: boolean } | null }; error: unknown }> } } };

/** True when Auth reports the account as anonymous. Fails closed on lookup errors. */
export async function isGuestUser(userId: string, claims?: Record<string, unknown>, admin?: AdminLike): Promise<boolean> {
  if (claims?.["is_anonymous"] === true) return true;
  const db = admin ?? ((await import("@/integrations/supabase/client.server")).supabaseAdmin as unknown as AdminLike);
  const { data, error } = await db.auth.admin.getUserById(userId);
  if (error || !data.user) throw new Error("Could not verify account status. Please try again.");
  return data.user.is_anonymous === true;
}

export class GuestRestrictedError extends Error {
  constructor() { super("Secure your account with an email address to use this feature."); }
}

export async function assertNotGuest(userId: string, claims?: Record<string, unknown>, admin?: AdminLike) {
  if (await isGuestUser(userId, claims, admin)) throw new GuestRestrictedError();
}

/** Guests may create at most one private household, and only while the gate is on. */
export async function assertGuestMayCreateHousehold(
  userId: string,
  claims: Record<string, unknown> | undefined,
  db: AdminLike & { from: (t: string) => any },
) {
  if (!(await isGuestUser(userId, claims, db))) return;
  if (!isGuestOnboardingEnabled()) throw new GuestRestrictedError();
  const { count, error } = await db.from("family_users").select("family_id", { count: "exact", head: true }).eq("user_id", userId);
  if (error) throw new Error("Could not verify account status. Please try again.");
  if ((count ?? 0) >= GUEST_HOUSEHOLD_LIMIT) throw new Error("Guest accounts can have one private household.");
}
