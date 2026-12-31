import { afterEach, beforeEach, expect, it, vi } from "vitest";

const api = vi.hoisted(() => ({
  getSession: vi.fn(), authorizeScheduleTap: vi.fn(), registerIosPush: vi.fn(), revokeIosPush: vi.fn(), iosPushRegistrationEnvironment: vi.fn(), iosPushOptIn: vi.fn(),
}));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { getSession: api.getSession } } }));
vi.mock("@/lib/ios-push.functions", () => api);
import { syncPush, detachPush, changePushConsent, matchPushDevice, observePushSession, takeCurrentPushTap } from "@/lib/native-push-sync";

const scope = { userId: "owner", family_id: "household" };
const jwt = (session_id: string) => `a.${btoa(JSON.stringify({ sub: "owner", session_id }))}.b`;
const session = (id: string) => ({ data: { session: { user: { id: "owner" }, access_token: jwt(id) } } });
const postMessage = vi.fn();
const token = { enabled: true, environment: "sandbox", bindingId: "binding", token: "ab12" };
const start = () => syncPush(scope, () => scope);
const changed = () => window.dispatchEvent(new Event("ofc-push-changed"));
let enabled: boolean;
let permission: string | undefined;
let value: string;

beforeEach(() => {
  vi.resetAllMocks();
  enabled = true;
  permission = undefined;
  value = token.token;
  api.getSession.mockResolvedValue(session("one"));
  api.iosPushRegistrationEnvironment.mockResolvedValue("sandbox");
  api.registerIosPush.mockResolvedValue({ bindingId: "binding", revision: 1 });
  api.revokeIosPush.mockResolvedValue({ ok: true });
  postMessage.mockImplementation(async ({ op }) => {
    if (op === "enable") enabled = true;
    if (op === "clear") enabled = false;
    if (op === "take") return { intent: "timesheets" };
    if (op === "registration" && enabled) return { ...token, token: value };
    return { enabled, ...(permission ? { permission } : {}) };
  });
  vi.stubGlobal("window", Object.assign(new EventTarget(), {
    location: { origin: "https://ourfamilycalendar.com" },
    webkit: { messageHandlers: { ofcPush: { postMessage } } },
  }));
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("Unexpected network call")));
});
afterEach(async () => {
  detachPush();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

it("requires explicit consent, registers on enable and renews on foreground, then revokes", async () => {
  enabled = false;
  await start();
  expect(postMessage.mock.calls.map(([x]) => x.op)).toEqual(["sync"]);
  expect(api.registerIosPush).not.toHaveBeenCalled();
  await changePushConsent(scope, true);
  await vi.waitFor(() => expect(api.registerIosPush).toHaveBeenCalledTimes(1));
  expect(api.registerIosPush.mock.calls[0]![0].data).toEqual({ bindingId: "binding", environment: "sandbox", token: "ab12", familyId: "household" });
  await start();
  await vi.waitFor(() => expect(api.registerIosPush).toHaveBeenCalledTimes(2));
  await changePushConsent(scope, false);
  await vi.waitFor(() => expect(api.revokeIosPush).toHaveBeenCalledTimes(1));
  expect(api.revokeIosPush.mock.calls[0]![0].data).toEqual({ bindingId: "binding" });
});

it("maps only a verified synthetic caregiver workspace to null", async () => {
  const privateScope = { userId: "owner", family_id: "caregiver:owner" };
  await syncPush(privateScope, () => privateScope);
  await vi.waitFor(() => expect(api.registerIosPush).toHaveBeenCalledOnce());
  expect(api.registerIosPush.mock.calls[0]![0].data.familyId).toBeNull();
});

it("sends no token when the server gate is off or the environment differs", async () => {
  api.iosPushRegistrationEnvironment.mockResolvedValueOnce(null).mockResolvedValueOnce("production");
  await start();
  await vi.waitFor(() => expect(api.iosPushRegistrationEnvironment).toHaveBeenCalledOnce());
  changed();
  await vi.waitFor(() => expect(api.iosPushRegistrationEnvironment).toHaveBeenCalledTimes(2));
  expect(api.registerIosPush).not.toHaveBeenCalled();
});

it("serializes rotation and coalesces repeated changes to the latest token", async () => {
  let finish!: () => void;
  api.registerIosPush.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ bindingId: "binding" }); }));
  await start();
  await vi.waitFor(() => expect(finish).toBeDefined());
  value = "ab34"; changed();
  value = "ab56"; changed();
  expect(api.registerIosPush).toHaveBeenCalledOnce();
  finish();
  await vi.waitFor(() => expect(api.registerIosPush).toHaveBeenCalledTimes(2));
  expect(api.registerIosPush.mock.calls[1]![0].data.token).toBe("ab56");
});

it("checks membership, the same user's session and final middleware bearer, including revoke", async () => {
  await start();
  await vi.waitFor(() => expect(api.registerIosPush).toHaveBeenCalledOnce());
  const init = { headers: { Authorization: "Bearer " + jwt("two") } };
  const register = api.registerIosPush.mock.calls[0]![0];
  await expect(register.fetch("/rpc", init)).rejects.toThrow("Stale");
  api.getSession.mockResolvedValue(session("two"));
  expect(await takeCurrentPushTap(scope, "owner", () => true)).toBeUndefined();
  observePushSession(jwt("two"));
  await vi.waitFor(() => expect(api.revokeIosPush).toHaveBeenCalledOnce());
  await expect(api.revokeIosPush.mock.calls[0]![0].fetch("/rpc", init)).rejects.toThrow("Stale");
  expect(postMessage).toHaveBeenLastCalledWith({ op: "clear", scope: "" });
});

it("drops pending registration on logout during preflight", async () => {
  let finish!: () => void;
  api.iosPushRegistrationEnvironment.mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve("sandbox"); }));
  await start();
  await vi.waitFor(() => expect(finish).toBeDefined());
  detachPush();
  finish();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(api.registerIosPush).not.toHaveBeenCalled();
});

it("revokes on permission loss even after a cold start with no in-memory acknowledgement", async () => {
  postMessage.mockResolvedValueOnce({ enabled: false, revokedId: "former" });
  await start();
  await vi.waitFor(() => expect(api.revokeIosPush).toHaveBeenCalledOnce());
  expect(api.revokeIosPush.mock.calls[0]![0].data.bindingId).toBe("former");
  expect(api.registerIosPush).not.toHaveBeenCalled();
});

it("ignores taps before session sync and after a membership replacement", async () => {
  let current = scope;
  const take = () => takeCurrentPushTap(scope, "workspace", () => true);
  expect(await take()).toBeUndefined();
  await syncPush(scope, () => current);
  expect(await take()).toEqual({ to: "/caregiver/timesheets", search: { family_id: "household" } });
  current = { ...scope };
  expect(await take()).toBeUndefined();
  expect(postMessage.mock.calls.filter(([x]) => x.op === "take")).toHaveLength(1);
});

it("registers another signed-in iPhone from the account's Push choices when iOS already allows alerts", async () => {
  enabled = false;
  permission = "granted";
  api.iosPushOptIn.mockResolvedValue({ wanted: true });
  await start();
  await vi.waitFor(() => expect(api.registerIosPush).toHaveBeenCalledOnce());
  expect(api.iosPushOptIn.mock.calls[0]![0].data).toEqual({ familyId: "household" });
  expect(postMessage.mock.calls.map(([x]) => x.op)).toContain("enable");
});

it("asks a never-asked eligible iPhone once after sign-in and registers after permission", async () => {
  enabled = false;
  permission = "prompt";
  api.iosPushOptIn.mockResolvedValue({ wanted: true });
  await start();
  await vi.waitFor(() => expect(api.registerIosPush).toHaveBeenCalledOnce());
  await start();
  expect(postMessage.mock.calls.filter(([x]) => x.op === "enable")).toHaveLength(1);
});

it("does not repeat an automatic prompt on resume even if the bridge still reports never asked", async () => {
  enabled = false;
  permission = "prompt";
  api.iosPushOptIn.mockResolvedValue({ wanted: true });
  postMessage.mockImplementation(async () => ({ enabled: false, permission: "prompt" }));
  await start();
  await vi.waitFor(() => expect(postMessage.mock.calls.filter(([x]) => x.op === "enable")).toHaveLength(1));
  await start();
  await matchPushDevice(scope);
  expect(postMessage.mock.calls.filter(([x]) => x.op === "enable")).toHaveLength(1);
  expect(api.registerIosPush).not.toHaveBeenCalled();
});

it("preserves an iPhone's denied permission without an automatic prompt", async () => {
  enabled = false;
  permission = "denied";
  api.iosPushOptIn.mockResolvedValue({ wanted: true });
  await start();
  await matchPushDevice(scope);
  expect(postMessage.mock.calls.filter(([x]) => x.op === "enable")).toHaveLength(0);
  expect(api.registerIosPush).not.toHaveBeenCalled();
});

it("never prompts when all Push choices are off or the recipient is ineligible", async () => {
  enabled = false;
  permission = "prompt";
  for (const reply of [{ wanted: false }, { wanted: null }]) {
    api.iosPushOptIn.mockResolvedValue(reply);
    await start();
    await matchPushDevice(scope);
    detachPush();
  }
  expect(postMessage.mock.calls.filter(([x]) => x.op === "enable")).toHaveLength(0);
  expect(api.registerIosPush).not.toHaveBeenCalled();
});

it("leaves the device alone when every Push choice is off or no answer arrives", async () => {
  enabled = false;
  permission = "granted";
  for (const reply of [{ wanted: false }, { wanted: null }, undefined]) {
    api.iosPushOptIn.mockResolvedValueOnce(reply);
    await start();
    await vi.waitFor(() => expect(api.iosPushOptIn).toHaveBeenCalled());
    detachPush();
    api.iosPushOptIn.mockClear();
  }
  expect(postMessage.mock.calls.map(([x]) => x.op)).not.toContain("enable");
  expect(api.registerIosPush).not.toHaveBeenCalled();
});

it("retires a registered iPhone on resume once every Push choice was switched off elsewhere", async () => {
  api.iosPushOptIn.mockResolvedValue({ wanted: true });
  await start();
  await vi.waitFor(() => expect(api.registerIosPush).toHaveBeenCalledOnce());
  expect(api.revokeIosPush).not.toHaveBeenCalled(); // Push still wanted: the registration stays
  detachPush();
  await vi.waitFor(() => expect(api.revokeIosPush).toHaveBeenCalledOnce());
  vi.clearAllMocks();
  enabled = true; // a later launch of the same registered iPhone
  const bridge = postMessage.getMockImplementation()!;
  postMessage.mockImplementation(async (body) => body.op === "clear" && enabled
    ? { ...(await bridge(body)), revokedId: "binding" } : bridge(body)); // iOS reports the binding it retired
  api.iosPushOptIn.mockResolvedValue({ wanted: false });
  await start();
  await vi.waitFor(() => expect(api.revokeIosPush).toHaveBeenCalled());
  expect(api.revokeIosPush.mock.calls[0]![0].data).toEqual({ bindingId: "binding" });
  expect(enabled).toBe(false);
  expect(postMessage.mock.calls.map(([x]) => x.op)).not.toContain("enable");
});

it("retires this iPhone's registration once the person has switched every Push choice off", async () => {
  await start();
  await vi.waitFor(() => expect(api.registerIosPush).toHaveBeenCalledOnce());
  api.iosPushOptIn.mockResolvedValue({ wanted: false });
  await matchPushDevice(scope);
  await vi.waitFor(() => expect(api.revokeIosPush).toHaveBeenCalledOnce());
  expect(api.revokeIosPush.mock.calls[0]![0].data).toEqual({ bindingId: "binding" });
});

it("keeps a badge-only iPhone subscribed without prompting for alerts", async () => {
  postMessage.mockImplementation(async ({ op }) => ({
    ...(op === "registration" ? token : {}), enabled:false, permission:"denied", scheduleRouting:true, badgeEnabled:true,
  }));
  await start();
  await vi.waitFor(() => expect(api.registerIosPush).toHaveBeenCalledOnce());
  expect(api.registerIosPush.mock.calls[0]![0].data.routing).toEqual({alerts:false,badges:true});
  expect(postMessage.mock.calls.map(([op]) => op.op)).not.toContain("enable");
  expect(api.revokeIosPush).not.toHaveBeenCalled();
});

it("drops a notice if the session changes during authenticated lookup", async () => {
  const notice = "aa695801-608b-4b55-ac1a-20766204f0ff";
  await start();
  postMessage.mockImplementation(async ({op}) => op==="take" ? {intent:"schedule",notice} : {});
  api.authorizeScheduleTap.mockImplementation(async () => {
    api.getSession.mockResolvedValue(session("two"));
    return true;
  });
  expect(await takeCurrentPushTap(scope,"owner",()=>true)).toBeUndefined();
  expect(api.authorizeScheduleTap).toHaveBeenCalledWith(expect.objectContaining({data:{familyId:"household",role:"owner",notice}}));
});
