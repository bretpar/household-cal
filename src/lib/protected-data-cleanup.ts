import type { QueryClient, QueryKey } from "@tanstack/react-query";

import type { AccessLoss } from "@/lib/access-loss";
import { clearCalendarAnchors } from "@/lib/calendar-anchor-session";
import { clearEventCache } from "@/lib/event-cache";
import { clearTimesheetSessions } from "@/lib/timesheet-draft-session";
import { clearNativeCalendarCache } from "@/lib/native-calendar-cache";

// These entries describe only the active household and have no household id in
// their key. Other households' explicitly scoped entries are left untouched.
const ACTIVE_HOUSEHOLD_ROOTS = new Set([
  "apple-subscriptions",
  "babysitter-setup",
  "calendar-sync",
  "caregiver-preview",
  "email-summaries",
  "google-calendar-list",
  "google-sync-settings",
  "google-watch-health",
  "household-access",
  "household-timesheets",
  "owner-managed-caregivers",
  "owner-managed-sheet",
  "pay-settings",
  "shift-settings",
  "timesheet-notify-settings",
]);

// Mixed caregiver responses contain connected-household data alongside other
// authorized households. Refetching restores the remaining authorized slices;
// private work, contacts, timesheets and Google settings are deliberately absent.
const MIXED_CONNECTED_ROOTS = new Set(["caregiver-connected", "my-families"]);

function keyContains(value: unknown, expected: string): boolean {
  if (typeof value === "string") return value.includes(expected);
  if (Array.isArray(value)) return value.some(item => keyContains(item, expected));
  if (value && typeof value === "object") return Object.values(value).some(item => keyContains(item, expected));
  return false;
}

export function queryContainsHousehold(queryKey: QueryKey, loss: Extract<AccessLoss, { kind: "household" }>): boolean {
  const root = typeof queryKey[0] === "string" ? queryKey[0] : "";
  if (keyContains(queryKey, loss.familyId)) return true;
  if (MIXED_CONNECTED_ROOTS.has(root)) return queryKey.length === 1 || queryKey[1] === loss.userId;
  return ACTIVE_HOUSEHOLD_ROOTS.has(root);
}

/** Existing sign-out/account-switch teardown, also used when Auth emits no event. */
export async function clearProtectedSessionData(queryClient: QueryClient): Promise<void> {
  clearEventCache();
  clearCalendarAnchors();
  clearTimesheetSessions();
  const nativeClear = clearNativeCalendarCache();
  const cancelled = queryClient.cancelQueries();
  queryClient.clear();
  await Promise.all([cancelled, nativeClear]);
}

/** Removes only the confirmed lost household and cancels its obsolete reads first. */
export async function clearProtectedHouseholdData(
  queryClient: QueryClient,
  loss: Extract<AccessLoss, { kind: "household" }>,
): Promise<void> {
  clearEventCache(loss);
  clearCalendarAnchors(loss);
  clearTimesheetSessions(loss);
  // The connected caregiver snapshot aggregates several households, so it is
  // dropped whole; private work and unrelated owner households are kept.
  const nativeClear = Promise.all([
    clearNativeCalendarCache({ userId: loss.userId, familyId: loss.familyId }),
    clearNativeCalendarCache({ userId: loss.userId, familyId: "caregiver-connected" }),
  ]);
  const predicate = (query: { queryKey: QueryKey }) => queryContainsHousehold(query.queryKey, loss);
  const cancelled = queryClient.cancelQueries({ predicate });
  // cancel() marks a retryer obsolete synchronously; removal then prevents a
  // late response from making the invalidated household visible again.
  queryClient.removeQueries({ predicate });
  await Promise.all([cancelled, nativeClear]);
}
