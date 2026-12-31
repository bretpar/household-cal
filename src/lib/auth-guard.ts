import { offlineMembership } from "./offline-calendar";
import { detachPush, observePushSession, syncPush } from "@/lib/native-push-sync";
import { supabase } from "@/integrations/supabase/client";
import { ensureFamilyMembership } from "@/lib/calendar.functions";
import { withTimeout } from "@/lib/with-timeout";
import { hasCalendarSetup } from "@/lib/onboarding-calendar-session";
import { isNativeApp } from "@/lib/native-auth";
import { isConfirmedSessionError, reportAccessLoss } from "@/lib/access-loss";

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
/** Membership verified by the last guard pass (retained during same-user re-verification). */
let verifiedMembership: { userId: string; family_id: string; role: string | null } | null = null;
type VerifiedAccess = "household" | "connected" | "private" | null;
let verifiedAccess: VerifiedAccess = null;
export function getVerifiedMembership() {
  return verifiedMembership;
}
/** Subscribers (React via useSyncExternalStore) re-render when membership changes. */
const membershipListeners = new Set<() => void>();
function setVerifiedMembership(next: typeof verifiedMembership, access?: VerifiedAccess) {
  if (
    next === verifiedMembership ||
    (next && verifiedMembership && next.userId === verifiedMembership.userId &&
      next.family_id === verifiedMembership.family_id && next.role === verifiedMembership.role)
  ) {
    if (access !== undefined) verifiedAccess = next ? access : null;
    return;
  }
  verifiedMembership = next;
  if (next) void syncPush(next, getVerifiedMembership);
  else detachPush();
  verifiedAccess = next ? access ?? null : null;
  membershipListeners.forEach((l) => l());
}

/** Applies only a successful server membership answer and cleans up the scope it replaces. */
function confirmVerifiedMembership(next: typeof verifiedMembership, access: VerifiedAccess) {
  const previous = verifiedMembership;
  const previousAccess = verifiedAccess;
  const sameScope = previous && next && previous.userId === next.userId &&
    previous.family_id === next.family_id && previous.role === next.role;
  const retainedHousehold = sameScope && (
    (previousAccess === "household" && access === "household") ||
    (previousAccess === "connected" && access === "connected") ||
    (previousAccess === "private" && access === "private")
  );
  if (previous && !previous.family_id.startsWith("caregiver:") && !retainedHousehold) {
    authGeneration++;
    guardCache = null;
    guardInFlight = null;
    reportAccessLoss({ kind: "household", userId: previous.userId, familyId: previous.family_id });
  }
  setVerifiedMembership(next, access);
  offlineMembership(verifiedMembership, access);
}

function confirmSessionLoss(gen: number) {
  const userId = verifiedMembership?.userId ?? guardCache?.userId ?? null;
  sessionLossGeneration = gen;
  authGeneration++;
  guardCache = null;
  guardInFlight = null;
  // Keep the existing native destination: only an actual SIGNED_OUT event
  // selects welcome; a cold or locally invalidated session still uses /auth.
  setVerifiedMembership(null);
  offlineMembership(null, null);
  reportAccessLoss({ kind: "session", userId });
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
/** Bumped on every auth re-verification or identity change; older results are discarded. */
let authGeneration = 0;
let sessionLossGeneration = -1;
/** Every uncached check gets a sequence; only the newest committed check (or a later one) may write membership/cache. */
let verificationSeq = 0;
let committedSeq = 0;
/** Last user reported by Supabase Auth events (undefined until the first event). */
let sessionUserId: string | null | undefined;
function canCommit(gen: number, seq: number, userId: string | null) {
  if (gen !== authGeneration || seq < committedSeq) return false;
  if (userId && typeof sessionUserId === "string" && sessionUserId !== userId) return false;
  committedSeq = seq;
  return true;
}
// Keep late family re-verifications aligned with the shared sign-out button
// and root listener. A cold signed-out deep link still goes through /auth.
let nativeSignedOut = false;
if (typeof window !== "undefined") {
  supabase.auth.onAuthStateChange((event, session) => {
    sessionUserId = session?.user.id ?? null;
    if (session) observePushSession(session.access_token);
    if (!session && !verifiedMembership && (event === "SIGNED_OUT" || event === "INITIAL_SESSION")) {
      offlineMembership(null, null);
      detachPush();
    }
    if (event !== "TOKEN_REFRESHED" && event !== "INITIAL_SESSION") {
      const sameVerifiedUser = event === "SIGNED_IN" && session?.user.id != null && session.user.id === verifiedMembership?.userId;
      nativeSignedOut = event === "SIGNED_OUT" && isNativeApp();
      authGeneration++;
      guardCache = null;
      guardInFlight = null;
      if (sameVerifiedUser) {
        // Foreground tab switches can repeat SIGNED_IN. Keep the verified scope
        // mounted while stale results are invalidated and access is checked again.
        void retryGuard(window.location.pathname).then(() => {
          if (verifiedMembership) void syncPush(verifiedMembership, getVerifiedMembership);
        }).catch(() => {});
      } else {
        offlineMembership(null, null);
        setVerifiedMembership(null);
      }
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
    const local = await readLocalSessionState();
    if (gen !== authGeneration) return resolveGuard(pathname);
    // Same classification as the startup/fallback paths: definitive auth
    // errors clear verified scope now; retryable ones keep cached data but
    // grant nothing new (recoverable retry screen).
    if (local.kind === "revoked") {
      guardCache = null;
      confirmSessionLoss(gen);
      return { redirectTo: nativeSignedOut ? "/" as const : "/auth" as const };
    }
    if (local.kind === "uncertain") return { accessError: true as const };
    const session = local.session;
    if (guardCache && session?.user.id === guardCache.userId) {
      const user = guardCache.user as NonNullable<typeof session>["user"];
      return guardCache.caregiver
        ? { user, family_id: null, independent_caregiver: true as const }
        : { user, family_id: guardCache.family_id as string };
    }
    guardCache = null;
  }
  // Share one in-flight check between beforeLoad and the mount effect.
  if (guardInFlight?.pathname === pathname && guardInFlight.gen === gen) return guardInFlight.promise;
  const seq = ++verificationSeq;
  const promise = resolveGuardUncached(pathname, gen, seq);
  guardInFlight = { pathname, gen, promise };
  try {
    const result = await promise;
    // Auth changed while this check ran: discard it and check the current user.
    if (gen !== authGeneration) {
      // confirmSessionLoss already produced the current signed-out answer; do
      // not start another check merely because it invalidated this generation.
      if (sessionLossGeneration === gen && "redirectTo" in result && (result.redirectTo === "/auth" || result.redirectTo === "/")) return result;
      return resolveGuard(pathname);
    }
    // A newer verification already committed its answer: never let this older one populate the cache.
    if (seq < committedSeq) return resolveGuard(pathname);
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
  authGeneration++;
  guardInFlight = null;
  guardCache = null;
}

type SessionUser = NonNullable<Awaited<ReturnType<typeof supabase.auth.getSession>>["data"]["session"]>["user"];

/** Returned Auth errors follow the same path as thrown transient failures. */
async function readLocalSession() {
  const { data, error } = await withTimeout(supabase.auth.getSession(), AUTH_TIMEOUT_MS, "Session");
  if (error) throw error;
  return data.session;
}

/**
 * Local session only (no network); the parallel membership call verifies the
 * token server-side. `undefined` = the local read failed (unknown), `null` =
 * the read succeeded and there is no session.
 */
type LocalSessionState =
  | { kind: "ok"; session: Awaited<ReturnType<typeof readLocalSession>> }
  | { kind: "revoked" }
  | { kind: "uncertain" };

/** Shared classifier for every guard path: returned and thrown errors alike. */
async function readLocalSessionState(): Promise<LocalSessionState> {
  try {
    return { kind: "ok", session: await readLocalSession() };
  } catch (error) {
    return isConfirmedSessionError(error) ? { kind: "revoked" } : { kind: "uncertain" };
  }
}

async function localUser(): Promise<SessionUser | null | undefined | "revoked"> {
  const local = await readLocalSessionState();
  if (local.kind === "revoked") return "revoked";
  return local.kind === "ok" ? local.session?.user ?? null : undefined;
}

/**
 * Three outcomes: verified user, confirmed revoked (definitive auth error or
 * no local session), or uncertain (user null, revoked false) when neither
 * the server nor the local session could be read.
 */
async function currentUser(): Promise<{ user: SessionUser | null; revoked: boolean }> {
  const localFallback = async () => {
    // Network/server failure is not access loss. Reuse the local identity for
    // the existing recoverable access-error screen; server functions still
    // verify the token and no protected cache is cleared.
    const local = await readLocalSessionState();
    if (local.kind === "ok") return { user: local.session?.user ?? null, revoked: !local.session };
    return { user: null, revoked: local.kind === "revoked" };
  };
  try {
    const { data, error } = await withTimeout(supabase.auth.getUser(), AUTH_TIMEOUT_MS, "Auth");
    if (!error) return { user: data.user, revoked: !data.user };
    if (isConfirmedSessionError(error)) return { user: null, revoked: true };
    return localFallback();
  } catch (error) {
    if (isConfirmedSessionError(error)) return { user: null, revoked: true };
    return localFallback();
  }
}

async function resolveGuardUncached(pathname: string, gen: number, seq: number) {
  // Run the sign-in and household checks in parallel: the server verifies the
  // caller's token itself, so a successful household answer already proves the
  // session is valid and the tabs don't wait for two sequential round-trips.
  const membershipPromise = withTimeout(ensureFamilyMembership(), AUTH_TIMEOUT_MS, "Household");
  // A successful membership answer proves the token server-side, so only a
  // failed answer needs the network Auth check (revoked/expired sessions).
  const local = await localUser();
  let revoked = local === "revoked";
  let user = local === "revoked" ? null : local;
  const membershipOk = user ? await membershipPromise.then(() => true, () => false) : false;
  if (!membershipOk && !revoked) {
    const checked = await currentUser();
    user = checked.user;
    revoked = checked.revoked;
  }
  if (!user && !revoked) {
    // Temporary verification failure: neither the server nor the local session
    // could be read. Not confirmed access loss, so keep any previously verified
    // cached state untouched and grant nothing new: the layout shows its
    // recoverable access-error/retry screen (fails closed when unverified).
    membershipPromise.catch(() => {});
    return { accessError: true as const };
  }
  if (!user || revoked) {
    membershipPromise.catch(() => {});
    if (gen === authGeneration) confirmSessionLoss(gen);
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
    if (canCommit(gen, seq, user.id)) confirmVerifiedMembership(null, null);
    return { accessError: true as const };
  }
  if (resolved) {
    if (!canCommit(gen, seq, user.id)) return { user: data.user };
    const caregiver = resolved.unified_caregiver || resolved.independent_caregiver;
    const access: VerifiedAccess = caregiver
      ? resolved.unified_caregiver && resolved.family_id ? "connected" : "private"
      : resolved.family_id ? "household" : null;
    confirmVerifiedMembership(
      caregiver
        ? { userId: user.id, family_id: resolved.family_id ?? `caregiver:${user.id}`, role: resolved.role ?? "caregiver" }
        : resolved.family_id
          ? { userId: user.id, family_id: resolved.family_id, role: resolved.role ?? null }
          : null,
      access,
    );
    if (resolved.unified_caregiver) {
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
    return { user: data.user, family_id: resolved.family_id };
  }

  // The server membership check failed. Fail closed only when we can confirm
  // the account truly has no household: read the caller's own membership rows
  // (the family_users SELECT policy allows user_id = auth.uid()). A confirmed
  // household-less account must not land on an empty calendar; if this read
  // also fails, the state is genuinely unknown, so keep the user in-app
  // rather than bouncing an established household through onboarding on a
  // transient error.
  let fallbackFailed = false;
  if (!onOnboarding) {
    const { data: memberships, error: membershipError } = await withTimeout(
      Promise.resolve(
        supabase.from("family_users").select("family_id").eq("user_id", data.user.id).limit(1),
      ),
      AUTH_TIMEOUT_MS,
      "Membership",
    ).catch(() => ({ data: null, error: new Error("timeout") }));
    if (!membershipError && (memberships?.length ?? 0) === 0) {
      // The caller-scoped read succeeded: this is confirmed membership loss,
      // not the transient failure path above.
      if (canCommit(gen, seq, data.user.id)) confirmVerifiedMembership(null, null);
      return { redirectTo: "/onboarding" as const };
    }
    fallbackFailed = !!membershipError;
  }
  // Household verification and its fallback both failed: report an explicit,
  // recoverable access error instead of an unverified user, so the shell can
  // show the access-error screen with a retry instead of loading forever.
  // Definitive failure of the newest check: retained membership is no longer verified.
  if (fallbackFailed && canCommit(gen, seq, data.user.id)) {
    guardCache = null;
    setVerifiedMembership(null);
  }
  return { accessError: true as const };
}

/** Clears stale guard state and re-runs the full auth + household check. */
export function retryGuard(pathname: string) {
  // A fresh, independent check supersedes any pending one.
  authGeneration++;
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
