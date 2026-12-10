import { supabase } from "@/integrations/supabase/client";
import { ensureFamilyMembership } from "@/lib/calendar.functions";
import { withTimeout } from "@/lib/with-timeout";
import { hasCalendarSetup } from "@/lib/onboarding-calendar-session";
import { isNativeApp } from "@/lib/native-auth";

const AUTH_TIMEOUT_MS = 10_000;

// Set once the layout has mounted in the browser. On the very first page load
// the guard must NOT redirect inside beforeLoad: the server streamed the shell
// for the originally requested URL, and a redirect processed before hydration
// makes the client render a different tree than the streamed HTML (React
// hydration error #418), which regenerates the whole tree and races any input
// on the target page. Deferring the initial check to a post-mount effect keeps
// hydration identical to the server shell; later client-side navigations are
// still fully gated by beforeLoad.
let hasMountedOnce = false;

/**
 * Last passed guard result for the signed-in user. Ordinary tab navigation
 * reuses it instead of re-running the auth + household round-trips. Only
 * results with a household are cached (so onboarding/invite claims always
 * re-check), and any auth change (sign-in, sign-out, user switch) clears it.
 */
const GUARD_TTL_MS = 5 * 60_000;
let guardCache: { userId: string; family_id: string | null; caregiver?: boolean; at: number; user: unknown } | null = null;
/** Membership verified by the last guard pass (cleared on any auth change). */
let verifiedMembership: { userId: string; family_id: string; role: string | null } | null = null;
export function getVerifiedMembership() {
  return verifiedMembership;
}
/** Subscribers (React via useSyncExternalStore) re-render when membership changes. */
const membershipListeners = new Set<() => void>();
function setVerifiedMembership(next: typeof verifiedMembership) {
  if (
    next === verifiedMembership ||
    (next && verifiedMembership && next.userId === verifiedMembership.userId &&
      next.family_id === verifiedMembership.family_id && next.role === verifiedMembership.role)
  ) return;
  verifiedMembership = next;
  membershipListeners.forEach((l) => l());
}
export function subscribeVerifiedMembership(listener: () => void) {
  membershipListeners.add(listener);
  return () => void membershipListeners.delete(listener);
}
let guardInFlight: {
  pathname: string;
  gen: number;
  promise: ReturnType<typeof resolveGuardUncached>;
} | null = null;
/** Bumped on every auth identity change; results from older generations are discarded. */
let authGeneration = 0;
// Keep late family re-verifications aligned with the shared sign-out button
// and root listener. A cold signed-out deep link still goes through /auth.
let nativeSignedOut = false;
if (typeof window !== "undefined") {
  supabase.auth.onAuthStateChange((event) => {
    if (event !== "TOKEN_REFRESHED" && event !== "INITIAL_SESSION") {
      nativeSignedOut = event === "SIGNED_OUT" && isNativeApp();
      authGeneration++;
      guardCache = null;
      guardInFlight = null;
      setVerifiedMembership(null);
    }
  });
}

export async function resolveGuard(pathname: string): ReturnType<typeof resolveGuardUncached> {
  const gen = authGeneration;
  const onOnboarding = pathname.startsWith("/onboarding");
  // Household results serve household paths; caregiver results serve /caregiver paths only.
  const pathMatchesCache = guardCache && (guardCache.caregiver ? pathname.startsWith("/caregiver") : !pathname.startsWith("/caregiver"));
  if (guardCache && pathMatchesCache && !onOnboarding && Date.now() - guardCache.at < GUARD_TTL_MS) {
    // Local session read only (no network); confirms the same user is still signed in.
    const { data } = await withTimeout(supabase.auth.getSession(), AUTH_TIMEOUT_MS, "Session");
    if (gen === authGeneration && guardCache && data.session?.user.id === guardCache.userId) {
      const user = guardCache.user as NonNullable<typeof data.session>["user"];
      return guardCache.caregiver
        ? { user, family_id: null, independent_caregiver: true as const }
        : { user, family_id: guardCache.family_id as string };
    }
    guardCache = null;
  }
  // Share one in-flight check between beforeLoad and the mount effect.
  if (guardInFlight?.pathname === pathname && guardInFlight.gen === gen) return guardInFlight.promise;
  const promise = resolveGuardUncached(pathname, gen);
  guardInFlight = { pathname, gen, promise };
  try {
    const result = await promise;
    // Auth changed while this check ran: discard it and check the current user.
    if (gen !== authGeneration) return resolveGuard(pathname);
    if ("family_id" in result && result.family_id && result.user) {
      guardCache = { userId: result.user.id, family_id: result.family_id, at: Date.now(), user: result.user };
    } else if ("independent_caregiver" in result && result.independent_caregiver && result.user && pathname.startsWith("/caregiver")) {
      guardCache = { userId: result.user.id, family_id: null, caregiver: true, at: Date.now(), user: result.user };
    }
    return result;
  } finally {
    if (guardInFlight?.promise === promise) guardInFlight = null;
  }
}

/**
 * Warm resume: drop a possibly-stuck in-flight check and the cached result so
 * the next guard run starts fresh. Does not sign anyone out.
 */
export function resetGuardForResume() {
  guardInFlight = null;
  guardCache = null;
}

/** Local session only (no network); the parallel membership call verifies the token server-side. */
async function localUser() {
  try {
    const { data } = await withTimeout(supabase.auth.getSession(), AUTH_TIMEOUT_MS, "Session");
    return data.session?.user ?? null;
  } catch {
    return null;
  }
}

async function currentUser() {
  try {
    const { data, error } = await withTimeout(supabase.auth.getUser(), AUTH_TIMEOUT_MS, "Auth");
    return error ? null : data.user;
  } catch {
    // Network stalled (e.g. right after an iOS resume): fall back to the
    // locally stored session; server functions still verify the token.
    try {
      const { data } = await withTimeout(supabase.auth.getSession(), AUTH_TIMEOUT_MS, "Session");
      return data.session?.user ?? null;
    } catch {
      return null;
    }
  }
}

async function resolveGuardUncached(pathname: string, gen: number) {
  // Run the sign-in and household checks in parallel: the server verifies the
  // caller's token itself, so a successful household answer already proves the
  // session is valid and the tabs don't wait for two sequential round-trips.
  const membershipPromise = withTimeout(ensureFamilyMembership(), AUTH_TIMEOUT_MS, "Household");
  // A successful membership answer proves the token server-side, so only a
  // failed answer needs the network Auth check (revoked/expired sessions).
  let user = await localUser();
  const membershipOk = user ? await membershipPromise.then(() => true, () => false) : false;
  if (user && !membershipOk) user = await currentUser();
  if (!user) {
    membershipPromise.catch(() => {});
    return { redirectTo: nativeSignedOut ? "/" as const : "/auth" as const };
  }
  const data = { user };

  // Resolves an existing membership only; brand-new users get no household and
  // are sent to onboarding. Invited users accept through their token link.
  // A failed lookup must NOT be treated as "no household" — keep established
  // users in the app instead of bouncing them through onboarding.
  const onOnboarding = pathname.startsWith("/onboarding");
  let resolved: { family_id: string | null; role?: string | null; independent_caregiver?: boolean; unified_caregiver?: boolean } | undefined;
  try {
    resolved = await membershipPromise;
  } catch {
    // leave `resolved` undefined so the error path below keeps the user in-app
  }

  // A household without a verified role is not confirmed access: use the
  // existing access-error/retry path rather than trusting family_id alone.
  if (resolved && resolved.family_id && !resolved.role) {
    return { accessError: true as const };
  }
  if (resolved) {
    if (resolved.unified_caregiver) {
      if (gen !== authGeneration) return { user: data.user };
      setVerifiedMembership({ userId: user.id, family_id: resolved.family_id ?? `caregiver:${user.id}`, role: resolved.role ?? "caregiver" });
      if (!pathname.startsWith("/caregiver")) {
        const redirectTo = pathname.startsWith("/calendar") ? "/caregiver/calendar" as const
          : pathname.startsWith("/timesheet") ? "/caregiver/timesheets" as const
          : pathname.startsWith("/settings") ? "/caregiver/settings" as const : "/caregiver/today" as const;
        return { redirectTo };
      }
      return { user: data.user, family_id: null, independent_caregiver: true };
    }
    if (resolved.independent_caregiver && (!resolved.family_id || pathname.startsWith("/caregiver"))) {
      if (!pathname.startsWith("/caregiver")) return { redirectTo: "/caregiver/today" as const };
      if (gen !== authGeneration) return { user: data.user };
      setVerifiedMembership({ userId: user.id, family_id: resolved.family_id ?? `caregiver:${user.id}`, role: resolved.role ?? "caregiver" });
      return { user: data.user, family_id: null, independent_caregiver: true };
    }
    // Caregivers with a private workspace use one combined Today/Calendar for every family.
    if (resolved.independent_caregiver && resolved.role === "viewer" && (pathname === "/today" || pathname.startsWith("/calendar"))) {
      return { redirectTo: pathname === "/today" ? ("/caregiver/today" as const) : ("/caregiver/calendar" as const) };
    }
    if (pathname.startsWith("/caregiver")) return { redirectTo: "/onboarding" as const };
    if (!resolved.family_id && !onOnboarding) return { redirectTo: "/onboarding" as const };
    if (resolved.family_id && onOnboarding && !(resolved.role === "owner" && hasCalendarSetup(user.id, resolved.family_id))) {
      return { redirectTo: "/calendar" as const };
    }
    if (gen !== authGeneration) return { user: data.user };
    setVerifiedMembership(
      resolved.family_id
        ? { userId: user.id, family_id: resolved.family_id, role: resolved.role ?? null }
        : null,
    );
    return { user: data.user, family_id: resolved.family_id };
  }

  // The server membership check failed. Fail closed only when we can confirm
  // the account truly has no household: read the caller's own membership rows
  // (the family_users SELECT policy allows user_id = auth.uid()). A confirmed
  // household-less account must not land on an empty calendar; if this read
  // also fails, the state is genuinely unknown, so keep the user in-app
  // rather than bouncing an established household through onboarding on a
  // transient error.
  if (!onOnboarding) {
    const { data: memberships, error: membershipError } = await withTimeout(
      Promise.resolve(
        supabase.from("family_users").select("family_id").eq("user_id", data.user.id).limit(1),
      ),
      AUTH_TIMEOUT_MS,
      "Membership",
    ).catch(() => ({ data: null, error: new Error("timeout") }));
    if (!membershipError && (memberships?.length ?? 0) === 0) {
      return { redirectTo: "/onboarding" as const };
    }
  }
  // Household verification and its fallback both failed: report an explicit,
  // recoverable access error instead of an unverified user, so the shell can
  // show the access-error screen with a retry instead of loading forever.
  return { accessError: true as const };
}

/** Clears stale guard state and re-runs the full auth + household check. */
export function retryGuard(pathname: string) {
  guardCache = null;
  guardInFlight = null;
  // Keep the last verified membership on screen while the check runs: clearing
  // it here blanked the calendar and hid the tabs on every warm resume. The
  // resolved check overwrites it (including with null when access is truly
  // gone), and the layout's access-error screen still blocks content on
  // failure.
  return resolveGuard(pathname);
}

/** Called by the layout after its first browser mount. */
export function markLayoutMounted() {
  hasMountedOnce = true;
}

export function hasLayoutMounted() {
  return hasMountedOnce;
}
