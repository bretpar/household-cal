import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Public: whether the Get Started (guest) option may be offered. */
export const getGuestOnboardingAvailability = createServerFn({ method: "GET" }).handler(async () => {
  const { isGuestOnboardingEnabled, guestCaptchaSiteKey } = await import("@/lib/guest-access.server");
  const captchaSiteKey = guestCaptchaSiteKey();
  // Never offer guest sign-up without CAPTCHA configured.
  return { enabled: isGuestOnboardingEnabled() && captchaSiteKey !== null, captchaSiteKey };
});

const db = async () => (await import("@/integrations/supabase/client.server")).supabaseAdmin as never;
const run = async <T>(fn: () => Promise<T>): Promise<T | { error: string }> => {
  try { return await fn(); }
  catch (e) {
    const { VerificationError } = await import("@/lib/account-verification.server");
    if (e instanceof VerificationError) return { error: e.message };
    console.error("[account-verification]", e);
    return { error: "Something went wrong. Please try again." };
  }
};

/** The signed-in account's verification state, decided by the server. */
export const getMyAccountVerification = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { verificationStatus, resolveGuest } = await import("@/lib/account-verification.server");
    const admin = await db();
    await resolveGuest(admin, context.userId);
    return verificationStatus(admin, context.userId);
  });

export const startAccountVerification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ email: z.string().max(254) }).parse(d))
  .handler(async ({ data, context }) => run(async () => {
    const { isGuestOnboardingEnabled } = await import("@/lib/guest-access.server");
    const { startVerification, VerificationError } = await import("@/lib/account-verification.server");
    if (!isGuestOnboardingEnabled()) throw new VerificationError("Securing accounts isn't available yet.");
    return startVerification({ db: await db() }, context.userId, data.email);
  }));

export const proveAccountEmail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ code: z.string().regex(/^\d{6}$/).optional(), token: z.string().max(200).optional() }).parse(d))
  .handler(async ({ data, context }) => run(async () => {
    const { proveEmail } = await import("@/lib/account-verification.server");
    return proveEmail({ db: await db() }, context.userId, data);
  }));

export const finalizeAccountVerification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => run(async () => {
    const { finalizeVerification } = await import("@/lib/account-verification.server");
    return finalizeVerification({ db: await db() }, context.userId);
  }));

export const cancelAccountVerification = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => run(async () => {
    const { cancelVerification } = await import("@/lib/account-verification.server");
    await cancelVerification(await db(), context.userId);
    return { ok: true };
  }));
