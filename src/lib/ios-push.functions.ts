import { z } from "zod";
import { createServerFn } from "@tanstack/react-start";

import { requireVerifiedAccount } from "@/lib/guest-access-middleware";
import { iosPushOptInInput, registerIosPushInput, revokeIosPushInput } from "@/lib/ios-push";

/**
 * iOS push device registration. The caller's identity and session come only from the
 * verified sign-in token (global guards in src/start.ts plus requireVerifiedAccount);
 * the request can never name a user, recipient, topic or URL.
 */
const sessionIdOf = (claims: unknown) => {
  const id = (claims as Record<string, unknown> | undefined)?.["session_id"];
  return typeof id === "string" ? id : undefined;
};

export const registerIosPush = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => registerIosPushInput.parse(d))
  .handler(async ({ data, context }) => {
    const { registerIosPushDevice } = await import("@/lib/ios-push.server");
    return registerIosPushDevice({ userId: context.userId, sessionId: sessionIdOf(context.claims) }, data);
  });

export const revokeIosPush = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => revokeIosPushInput.parse(d))
  .handler(async ({ data, context }) => {
    const { revokeIosPushDevice } = await import("@/lib/ios-push.server");
    return revokeIosPushDevice({ userId: context.userId, sessionId: sessionIdOf(context.claims) }, data.bindingId);
  });

// No device token should cross the network while registration is disabled.
export const iosPushRegistrationEnvironment = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .handler(async ({ context }) => {
    const { registrationEnvironmentFor } = await import("@/lib/ios-push.server");
    return registrationEnvironmentFor(context.userId);
  });

// Whether the caller themselves chose Push for timesheets; lets their other signed-in iPhones register. Never names a user.
export const iosPushOptIn = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => iosPushOptInInput.parse(d))
  .handler(async ({ data, context }) => {
    const { myTimesheetPushOptIn } = await import("@/lib/timesheet-notification-prefs.server");
    const timesheets = await myTimesheetPushOptIn(context.supabase as never, context.userId, data.familyId);
    if (timesheets.wanted || !data.scheduleRouting) return timesheets;
    const { reviewPushEnabled, schedulePushWanted } = await import("./ios-push.server");
    if (!reviewPushEnabled(context.userId)) return timesheets;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const wanted = await schedulePushWanted(supabaseAdmin as never, context.userId, data.familyId);
    return { wanted: wanted || timesheets.wanted };
  });

// Return only the authenticated account's aggregate. Do not cache across accounts.
export const myReviewBadge = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .handler(async ({ context }) => {
    const { scheduleAgreementsEnabled } = await import("./schedule-agreement-gate");
    if (!scheduleAgreementsEnabled) return null;
    const trusted = await context.supabase.rpc("session_trusted", {});
    if (trusted.error || trusted.data !== true) throw Error("Trusted session required");
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const result = await supabaseAdmin.rpc("review_badge_count" as never, { _user: context.userId } as never);
    if (result.error || !Number.isSafeInteger(result.data)) throw Error("Badge unavailable");
    return { userId: context.userId, count: Number(result.data) };
  });

export const authorizeScheduleTap = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .validator((input) => z.strictObject({
    notice: z.uuid(), familyId: z.uuid().nullable(), role: z.enum(["owner", "caregiver"]),
  }).parse(input))
  .handler(async ({ context, data }) => {
    const { reviewHouseholds } = await import("./schedule-agreement.server");
    const { inbox } = await import("./schedule-notices.server");
    const trusted = await context.supabase.rpc("session_trusted", {});
    if (trusted.error || trusted.data !== true || (!data.familyId && data.role !== "caregiver")) return false;
    const allowed = await reviewHouseholds(context.supabase as never, context.userId);
    const families = allowed.filter(id => !data.familyId || id === data.familyId);
    if (!families.length) return false;
    const rows = await inbox(context.userId, { role: data.role, families, notice: data.notice });
    return rows.some(row => row.id === data.notice && families.includes(row.familyId));
  });
