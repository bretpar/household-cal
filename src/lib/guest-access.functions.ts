import { createServerFn } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Public: whether the Get Started (guest) option may be offered. */
export const getGuestOnboardingAvailability = createServerFn({ method: "GET" }).handler(async () => {
  const { isGuestOnboardingEnabled, guestCaptchaSiteKey } = await import("@/lib/guest-access.server");
  const captchaSiteKey = guestCaptchaSiteKey();
  // Never offer guest sign-up without CAPTCHA configured.
  return { enabled: isGuestOnboardingEnabled() && captchaSiteKey !== null, captchaSiteKey };
});

/** The signed-in account's verification state, decided by the server. */
export const getMyAccountVerification = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { isGuestUser } = await import("@/lib/guest-access.server");
    const guest = await isGuestUser(context.userId, context.claims as Record<string, unknown> | undefined);
    return { verified: !guest };
  });
