import { createFileRoute } from "@tanstack/react-router";
import { authenticateCronRequest } from "@/integrations/supabase/cron-auth";

/** Dedicated minute retries: Apple codes are single-use and expire in five minutes. */
export const Route = createFileRoute("/api/public/apple/authorizations")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const denied = await authenticateCronRequest(request);
        if (denied) return denied;
        const { isAppleNativeSignInEnabled, isAppleNativeSignInConfigured, retryAppleAuthorizations } = await import("@/lib/apple-auth.server");
        if (!isAppleNativeSignInEnabled() || !isAppleNativeSignInConfigured()) return Response.json({ skipped: true });
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { encryptConnectionKey, decryptConnectionKey } = await import("@/lib/google/crypto.server");
        try {
          const result = await retryAppleAuthorizations(supabaseAdmin as never, { encrypt: encryptConnectionKey, decrypt: decryptConnectionKey });
          return Response.json(result);
        } catch {
          return Response.json({ error: "Apple authorization retry unavailable" }, { status: 503 });
        }
      },
    },
  },
});