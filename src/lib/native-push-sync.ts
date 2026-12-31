import { appBadgePreference } from "./app-badge-preference";
import { supabase } from "@/integrations/supabase/client";
import { pushAvailable, pushCommand, pushSession, readPushRegistration, takePushTap, type PushScreen, type Scope } from "./native-push";

type Current = () => Scope | null;
type Owner = {
  scope: Scope;
  sessionId: string;
  current: Current;
  binding?: string;
  request?: AbortController;
  ready: boolean;
  epoch: number;
  pendingRevoke?: string;
  busy: boolean;
  again: boolean;
  matched?: number;
  promptAttempted?: boolean;
};
// One shared load: sync now registers and checks the Push choices at the same time.
let loaded: Promise<typeof import("./ios-push.functions")> | undefined;
const pushApi = () => loaded ??= import("./ios-push.functions").catch(error => { loaded = undefined; throw error; });
let active: Owner | undefined;
let generation = 0;

// Client-side race fence only. Authentication is always performed by the server.
function sessionId(token: string | undefined, user: string) {
  try {
    const part = token?.split(".")[1];
    if (!part) return;
    const claims = JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/")));
    if (claims.sub === user && typeof claims.session_id === "string" && claims.session_id) return claims.session_id as string;
  } catch { /* missing or malformed session */ }
  return undefined;
}

async function currentSession(scope: Scope) {
  const { data, error } = await supabase.auth.getSession();
  const session = data.session;
  if (error || !session || session.user.is_anonymous || session.user.id !== scope.userId) return;
  return sessionId(session.access_token, scope.userId);
}

const live = (owner: Owner) => owner === active && owner.current() === owner.scope;

// TanStack's global auth middleware reads the session again. Check its final
// Authorization header too, immediately before dispatch, even for revocation.
function fencedFetch(owner: Owner, revoking = false): typeof fetch {
  return async (input, init) => {
    const bearer = new Headers(init?.headers).get("authorization")?.replace(/^Bearer /i, "");
    if ((!revoking && !live(owner)) || sessionId(bearer, owner.scope.userId) !== owner.sessionId ||
        new URL(input instanceof Request ? input.url : String(input), window.location.origin).origin !== window.location.origin) {
      throw new Error("Stale push session");
    }
    return fetch(input, { ...init, redirect: "error" });
  };
}

function revoke(owner: Owner, binding = owner.binding) {
  owner.epoch++;
  owner.request?.abort();
  if (!binding) return;
  if (binding === owner.binding) delete owner.binding;
  owner.pendingRevoke = binding;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2500);
  void pushApi().then(api =>
    api.revokeIosPush({ data: { bindingId: binding }, signal: controller.signal, fetch: fencedFetch(owner, true) })
  ).then(() => {
    if (owner.pendingRevoke === binding) delete owner.pendingRevoke;
  }).catch(() => {}).finally(() => clearTimeout(timer));
}

const familyOf = (scope: Scope) => scope.family_id === `caregiver:${scope.userId}` ? null : scope.family_id;

// The account's own Push choices are the consent. Bring this device in line with them:
// Register when iOS allows alerts, or ask once after sign-in when never asked.
// Retire it when every Push choice is off (also checked on resume for a registered
// device, so a choice made elsewhere reaches it). No authorized answer changes nothing.
async function matchDevice(owner: Owner, status: { enabled?: boolean; permission?: string; scheduleRouting?: boolean; badgeEnabled?: boolean }) {
  if (!owner.ready || !live(owner)) return;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const api = await pushApi();
    const reply = await api.iosPushOptIn({ data: { familyId: familyOf(owner.scope), ...(status.scheduleRouting ? { scheduleRouting: true as const } : {}) }, signal: controller.signal, fetch: fencedFetch(owner) });
    if (!live(owner) || controller.signal.aborted) return;
    if (reply?.wanted === true && !status.enabled && (status.permission === "granted" ||
        (status.permission === "prompt" && !owner.promptAttempted))) {
      if (status.permission === "prompt") owner.promptAttempted = true;
      await changePushConsent(owner.scope, true);
    }
    else if (reply?.wanted === false && status.enabled) {
      if (status.badgeEnabled) return; // retain badge-only devices independently of alert choices
      else await changePushConsent(owner.scope, false);
    }
    else return;
    window.dispatchEvent(new Event("ofc-push-ready"));
  } catch { /* the next sign-in, resume or change tries again */ }
  finally { clearTimeout(timer); }
}

/** After the person changes a Push choice: match this device to their saved choices now. */
export async function matchPushDevice(scope: Scope) {
  const owner = active;
  if (!owner || owner.scope !== scope || !live(owner) || !owner.ready) return;
  const status = await pushCommand("status", scope);
  if (status && live(owner)) await matchDevice(owner, status);
}

function onChange() {
  if (active) void drain(active);
}

// Coalesce callbacks during a request into one new native read. Never cache
// raw tokens, and never replay a prior request after a scope change.
async function drain(owner: Owner) {
  if (owner.busy) { owner.again = true; return; }
  owner.busy = true;
  try {
    do {
      owner.again = false;
      const epoch = owner.epoch;
      if (!live(owner) || await currentSession(owner.scope) !== owner.sessionId || !live(owner)) return;
      const registration = await readPushRegistration(owner.scope, owner.current);
      if (!registration || !live(owner) || epoch !== owner.epoch) continue;
      const controller = owner.request = new AbortController();
      const timer = setTimeout(() => controller.abort(), 10000);
      try {
        const api = await pushApi();
        const options = { signal: controller.signal, fetch: fencedFetch(owner) };
        const environment = await api.iosPushRegistrationEnvironment(options);
        if (environment !== registration.environment || controller.signal.aborted || owner.again || !live(owner)) continue;
        if (await currentSession(owner.scope) !== owner.sessionId || !live(owner) || controller.signal.aborted) continue;
        const familyId = familyOf(owner.scope);
        owner.binding = registration.bindingId; // revoke even if the first reply is lost
        const reply = await api.registerIosPush({ ...options, data: { ...registration, familyId } });
        if (live(owner) && !controller.signal.aborted && reply.bindingId === registration.bindingId) {
          owner.binding = reply.bindingId;
        }
      } catch (error) {
        if (live(owner) && !controller.signal.aborted && error instanceof Error &&
            error.message === "This device registration can't be used") {
          await changePushConsent(owner.scope, false);
          window.dispatchEvent(new Event("ofc-push-ready"));
        }
      } finally {
        clearTimeout(timer);
        if (owner.request === controller) delete owner.request;
      }
    } while (owner.again && live(owner));
  } catch { /* retry only on the next independent sync or token change */ }
  finally { owner.busy = false; }
}

export function detachPush() {
  if (!pushAvailable()) return;
  generation++;
  const old = active;
  active = undefined;
  window.removeEventListener("ofc-push-changed", onChange);
  if (old) revoke(old);
  void pushCommand("clear", null);
}

export function observePushSession(token: string | undefined) {
  if (active && sessionId(token, active.scope.userId) !== active.sessionId) detachPush();
}

export async function syncPush(scope: Scope, current: Current) {
  if (!pushAvailable() || current() !== scope) return;
  if (active && active.scope !== scope) detachPush();
  const attempt = ++generation;
  try {
    const id = await currentSession(scope);
    if (attempt !== generation || current() !== scope || !id) return;
    if (active && active.sessionId !== id) detachPush();
    pushSession.set(scope, id);
    const owner: Owner = active ??= { scope, current, sessionId: id, busy: false, again: false, ready: false, epoch: 0 };
    if (owner.pendingRevoke) revoke(owner, owner.pendingRevoke);
    window.addEventListener("ofc-push-changed", onChange);
    const status = await pushCommand("sync", scope, appBadgePreference());
    if (!live(owner) || !status) return;
    owner.ready = true;
    if (status.revokedId) revoke(owner, status.revokedId);
    if (status.enabled || status.badgeEnabled) void drain(owner);
    if ((status.enabled || status.permission === "granted" || (status.permission === "prompt" && !owner.promptAttempted)) &&
        Date.now() - (owner.matched ?? 0) > 5 * 60_000) {
      owner.matched = Date.now();
      void matchDevice(owner, status);
    }
    window.dispatchEvent(new Event("ofc-push-ready"));
  } catch { /* startup and resume are independent of push services */ }
}

export async function changePushConsent(scope: Scope, enabled: boolean) {
  const owner = active;
  if (!owner || owner.scope !== scope || !live(owner) || !owner.ready) return;
  if (enabled && (await currentSession(scope).catch(() => undefined) !== owner.sessionId || !live(owner))) return;
  const previous = owner.binding;
  if (!enabled) revoke(owner);
  const status = await pushCommand(enabled ? "enable" : "clear", scope);
  if (!live(owner)) return;
  if (status?.revokedId && previous !== status.revokedId) revoke(owner, status.revokedId);
  if (status?.enabled) void drain(owner);
  return status;
}

export async function takeCurrentPushTap(scope: Scope, screen: PushScreen, mounted: () => boolean) {
  const owner = active;
  if (!owner?.ready || owner.scope !== scope || !live(owner) || !mounted()) return;
  const valid = () => live(owner) && mounted();
  const target = await takePushTap(scope, screen, valid, async (notice) => {
    try {
      const api = await pushApi();
      if (!valid()) return false;
      return await api.authorizeScheduleTap({
        data: { notice, familyId: familyOf(scope), role: screen === "owner" ? "owner" : "caregiver" },
        fetch: fencedFetch(owner),
      });
    } catch { return false; }
  });
  if (target && await currentSession(scope).catch(() => undefined) === owner.sessionId && valid()) return target;
  return undefined;
}
