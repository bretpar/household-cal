import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { inboxInput, preferenceInput } from "./schedule-notices";

export const getScheduleNotices = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => inboxInput.parse(input))
  .handler(async ({ context, data }) =>
    (await import("./schedule-notices.server")).inbox(context.userId, data),
  );
export const scheduleEmailPreferences = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => preferenceInput.parse(input))
  .handler(async ({ context, data }) =>
    (await import("./schedule-notices.server")).preferences(context.userId, data),
  );
export const dismissPublication = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) => z.uuid().parse(input))
  .handler(async ({ context, data }) =>
    (await import("./schedule-notices.server")).markSeen(context.userId, data),
  );
