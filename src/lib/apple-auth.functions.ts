import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** Native Apple sign-in is offered only when the server gate is on and credentials exist. */
export const getAppleSignInAvailability = createServerFn({ method: "GET" }).handler(async () => {
  const { isAppleNativeSignInEnabled } = await import("@/lib/apple-auth.server");
  const configured = Boolean(process.env["APPLE_TEAM_ID"] && process.env["APPLE_KEY_ID"] && process.env["APPLE_PRIVATE_KEY"]);
  return { enabled: isAppleNativeSignInEnabled() && configured };
});

export const saveAppleAuthorization = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ code: z.string().min(10).max(2048).regex(/^[A-Za-z0-9._-]+$/) }).parse(d))
  .handler(async ({ data, context }) => {
    const { isAppleNativeSignInEnabled, storeAppleAuthorization } = await import("@/lib/apple-auth.server");
    if (!isAppleNativeSignInEnabled()) return { stored: false };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { encryptConnectionKey, decryptConnectionKey } = await import("@/lib/google/crypto.server");
    try {
      return await storeAppleAuthorization(supabaseAdmin as never, context.userId, data.code, { encrypt: encryptConnectionKey, decrypt: decryptConnectionKey });
    } catch (error) {
      console.error("[apple] authorization store failed", error);
      return { stored: false };
    }
  });
