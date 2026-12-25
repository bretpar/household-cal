type Scope = { userId: string; family_id: string };
type Operation = "sync" | "clear" | "status" | "enable" | "registration" | "take";
type Reply = {
  permission?: "granted" | "prompt" | "denied";
  enabled?: boolean;
  intent?: string;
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

export async function pushCommand(op: Operation, scope: Scope | null) {
  if (op !== "clear" && !scope) return;
  try {
    return await bridge()?.postMessage({ op, scope: scope ? `${scope.userId}:${scope.family_id}` : "" });
  } catch { return undefined; }
}

// Phase 2 should pull on sync and ofc-push-changed, using the same verified
// session for the entire request. Never put this result in a query cache.
export async function readPushRegistration(scope: Scope, current: () => Scope | null) {
  if (current() !== scope) return;
  const result = await pushCommand("registration", scope);
  if (current() !== scope || !result?.enabled || !result.bindingId || !result.environment ||
      !result.token || !/^(?:[a-f0-9]{2})+$/.test(result.token)) return;
  return { bindingId: result.bindingId, environment: result.environment, token: result.token };
}

export type PushScreen = "owner" | "caregiver" | "workspace";

export async function takePushTap(scope: Scope, screen: PushScreen, current: () => boolean) {
  if (!current()) return;
  const tap = await pushCommand("take", scope);
  if (!current() || tap?.intent !== "timesheets") return;
  if (screen === "owner") return { to: "/activities", search: { tab: "timesheets" } } as const;
  if (screen === "workspace") return { to: "/caregiver/timesheets" } as const;
  return { to: "/timesheet" } as const;
}
