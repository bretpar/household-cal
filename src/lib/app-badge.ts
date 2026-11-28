import { registerPlugin } from "@capacitor/core";

import { isNativeApp } from "@/lib/native-auth";
import { subscribeVerifiedMembership, getVerifiedMembership } from "@/lib/auth-guard";

type BadgePermission = "granted" | "denied" | "prompt" | "unavailable";
interface AppBadgePlugin {
  checkPermission(): Promise<{ badge: BadgePermission }>;
  requestPermission(): Promise<{ badge: BadgePermission }>;
  setCount(o: { count: number }): Promise<void>;
}
const AppBadge = registerPlugin<AppBadgePlugin>("AppBadge");

const PREF_KEY = "ofc-app-badge-enabled";
const REQUESTED_KEY = "ofc-app-badge-permission-requested";
const listeners = new Set<() => void>();

export const appBadgeSupported = () => typeof window !== "undefined" && isNativeApp();

/** Default on; only an explicit "0" is an opt-out. */
export function appBadgePreference(): boolean {
  if (typeof window === "undefined") return false;
  try { return window.localStorage.getItem(PREF_KEY) !== "0"; } catch { return false; }
}

function permissionAlreadyRequested(scope: NonNullable<ReturnType<typeof getVerifiedMembership>>): boolean {
  try { return window.localStorage.getItem(`${REQUESTED_KEY}:${scope.userId}:${scope.family_id}`) === "1"; }
  catch { return false; }
}

function markPermissionRequested(scope: NonNullable<ReturnType<typeof getVerifiedMembership>>) {
  try { window.localStorage.setItem(`${REQUESTED_KEY}:${scope.userId}:${scope.family_id}`, "1"); }
  catch { /* A native prompt still cannot repeat within this reconciliation pass. */ }
}
export function subscribeAppBadgePreference(l: () => void) {
  listeners.add(l);
  return () => void listeners.delete(l);
}

export async function appBadgePermission(): Promise<BadgePermission> {
  if (!appBadgeSupported()) return "unavailable";
  try { return (await AppBadge.checkPermission()).badge; } catch { return "unavailable"; }
}

/** Absolute count; 0 clears. Silent no-op on web or when the bridge is missing/denied. */
export async function setAppBadge(count: number): Promise<void> {
  if (!appBadgeSupported()) return;
  try { await AppBadge.setCount({ count: Math.max(0, Math.floor(count)) }); } catch { /* denied/unavailable */ }
}

/** Recheck system settings on resume, even when the count and opt-in are unchanged. */
export async function reconcileAppBadge(count: number, isCurrent: () => boolean, eligible = true): Promise<void> {
  if (!appBadgeSupported()) return;
  const scope = getVerifiedMembership();
  let permission = await appBadgePermission();
  // Never request or apply a count captured before sign-out, scope changes or a newer render.
  if (!isCurrent() || getVerifiedMembership() !== scope) return;
  if (
    eligible && appBadgePreference() && scope?.role === "owner" && permission === "prompt" &&
    !permissionAlreadyRequested(scope)
  ) {
    // Mark before awaiting so simultaneous launch/resume reconciliation cannot prompt twice.
    markPermissionRequested(scope);
    try { permission = (await AppBadge.requestPermission()).badge; }
    catch { permission = "unavailable"; }
  }
  if (!isCurrent() || getVerifiedMembership() !== scope) return;
  const allowed = eligible && permission === "granted" && appBadgePreference() && scope?.role === "owner";
  await setAppBadge(allowed ? count : 0);
}

/** Enabling asks for badge-only permission; returns the resulting state. */
export async function setAppBadgePreference(enabled: boolean): Promise<BadgePermission> {
  let state: BadgePermission = "unavailable";
  if (enabled && appBadgeSupported()) {
    try { state = (await AppBadge.requestPermission()).badge; } catch { state = "unavailable"; }
  }
  const on = enabled && state === "granted";
  try { window.localStorage.setItem(PREF_KEY, on ? "1" : "0"); } catch { /* ignore */ }
  if (!on) await setAppBadge(0);
  listeners.forEach((l) => l());
  return enabled ? state : "prompt";
}

// Sign-out, account/household switch or access loss clears verified membership: clear the icon.
if (typeof window !== "undefined") {
  subscribeVerifiedMembership(() => {
    if (!getVerifiedMembership()) void setAppBadge(0);
  });
}
