import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import { asEventInput } from "./calendar-ops";

export const getCaregiverEventForm = createServerFn({ method: "GET" }).middleware([requireSupabaseAuth])
  .inputValidator(z.object({ family_id: z.string().uuid(), from: z.string().datetime({ offset: true }), to: z.string().datetime({ offset: true }) }))
  .handler(async ({ data, context }) => {
    if (Date.parse(data.to) - Date.parse(data.from) > 120 * 86400000 || Date.parse(data.to) <= Date.parse(data.from)) throw new Error("Choose a shorter date range");
    const { caregiverEventForm } = await import("./caregiver-events.server");
    return caregiverEventForm(context.supabase, context.userId, data.family_id, data.from, data.to);
  });

export const saveCaregiverCalendarEvent = createServerFn({ method: "POST" }).middleware([requireSupabaseAuth])
  .inputValidator((value: unknown) => {
    const data = z.object({ family_id: z.string().uuid(), event_id: z.string().uuid().nullable(), occurrence_day: z.iso.date(), scope: z.enum(["this", "future", "series"]), input: z.unknown(), delete: z.boolean() }).parse(value);
    if (data.delete && !data.event_id) throw new Error("Event required");
    return { ...data, input: data.delete ? null : asEventInput(data.input) };
  })
  .handler(async ({ data, context }) => {
    const { mutateCaregiverEvent } = await import("./caregiver-events.server");
    return mutateCaregiverEvent(context.supabase, context.userId, data);
  });