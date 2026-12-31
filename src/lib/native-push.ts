export type Scope = { userId: string; family_id: string };
export const pushSession = new WeakMap<Scope, string>();
type Operation = "sync" | "clear" | "status" | "enable" | "registration" | "take";
type Reply = {
  permission?: "granted" | "prompt" | "denied";
  enabled?: boolean;
  intent?: string;
  notice?: string;
  scheduleRouting?: boolean;
  badgeEnabled?: boolean;
  revokedId?: string;
  token?: string;
  bindingId?: string;
  environment?: "sandbox" | "production";
};

function bridge() {
  if (typeof window === "undefined" || !["https://ourfamilycalendar.com", "https://www.ourfamilycalendar.com"].includes(window.location?.origin)) return;
  return (window as Window & {
    webkit?: { messageHandlers?: { ofcPush?: { postMessage(body: unknown): Promise<Reply> } } };
  }).webkit?.messageHandlers?.ofcPush;
}

export const pushAvailable = () => !!bridge();

export async function pushCommand(op: Operation, scope: Scope | null, badges?: boolean) {
  if (op !== "clear" && !scope) return;
  try {
    const session = scope && pushSession.get(scope);
    const key = scope ? `${scope.userId}:${scope.family_id}${session ? ":" + session : ""}` : "";
    return await bridge()?.postMessage({ op, scope: key, ...(badges === undefined ? {} : { badges: badges ? "1" : "0" }) });
  } catch { return undefined; }
}

// Never put this result in a query cache.
export async function readPushRegistration(scope: Scope, current: () => Scope | null) {
  if (current() !== scope) return;
  const result = await pushCommand("registration", scope);
  if (current() !== scope || (!result?.enabled && !result?.badgeEnabled) || !result.bindingId || !result.environment ||
      !result.token || !/^(?:[a-f0-9]{2})+$/.test(result.token)) return;
  return { bindingId: result.bindingId, environment: result.environment, token: result.token,
    ...(result.scheduleRouting === true ? { routing: { alerts: result.enabled === true, badges: result.badgeEnabled === true } } : {}) };
}

export type PushScreen = "owner" | "caregiver" | "workspace";

export async function takePushTap(scope: Scope, screen: PushScreen, current: () => boolean, authorize?: (notice: string) => Promise<boolean>) {
  if (!current()) return;
  const tap = await pushCommand("take", scope);
  if (!current()) return;
  if (tap?.intent === "schedule") {
    const notice = tap.notice;
    if (!notice || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(notice) ||
        !authorize || !(await authorize(notice)) || !current()) return;
    return screen === "owner"
      ? { to: "/activities", search: { tab: "reviews", notice } } as const
      : { to: "/caregiver/timesheets", search: { notice } } as const;
  }
  if (tap?.intent !== "timesheets") return;
  if (screen === "owner") return { to: "/activities", search: { tab: "timesheets" } } as const;
  if (screen === "workspace") {
    // Only the verified household can preselect a family. Ignore all payload IDs.
    if (scope.family_id.startsWith("caregiver:")) return;
    return { to: "/caregiver/timesheets", search: { family_id: scope.family_id } } as const;
  }
  return { to: "/timesheet" } as const;
}
