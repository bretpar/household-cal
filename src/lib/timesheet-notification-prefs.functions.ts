import { createServerFn } from "@tanstack/react-start";

import { requireVerifiedAccount } from "@/lib/guest-access-middleware";
import { timesheetPrefChangeInput, timesheetPrefScopeInput } from "@/lib/timesheet-notification-prefs";

/** The signed-in person's own timesheet Email/Push choices. Nobody can read or set another person's. */
export const getMyTimesheetNotificationPrefs = createServerFn({ method: "GET" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => timesheetPrefScopeInput.parse(d))
  .handler(async ({ data, context }) => {
    const { readMyTimesheetPrefs } = await import("@/lib/timesheet-notification-prefs.server");
    return readMyTimesheetPrefs(context.supabase as never, context.userId, data);
  });

export const setMyTimesheetNotificationPref = createServerFn({ method: "POST" })
  .middleware([requireVerifiedAccount])
  .inputValidator((d) => timesheetPrefChangeInput.parse(d))
  .handler(async ({ data, context }) => {
    const { writeMyTimesheetPref } = await import("@/lib/timesheet-notification-prefs.server");
    return writeMyTimesheetPref(context.supabase as never, context.userId, data);
  });
