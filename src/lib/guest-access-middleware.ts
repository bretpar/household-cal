import { createMiddleware } from "@tanstack/react-start";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

/** requireSupabaseAuth + refuse guest (anonymous) accounts, checked server-side. */
export const requireVerifiedAccount = createMiddleware({ type: "function" })
  .middleware([requireSupabaseAuth])
  .server(async ({ next, context }) => {
    const { assertNotGuest } = await import("@/lib/guest-access.server");
    await assertNotGuest(context.userId, context.claims as Record<string, unknown> | undefined);
    return next();
  });
