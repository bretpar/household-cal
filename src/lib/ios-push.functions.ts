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
    return myTimesheetPushOptIn(context.supabase as never, context.userId, data.familyId);
  });
