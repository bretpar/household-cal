import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { pushCommand, readPushRegistration, takePushTap } from "../src/lib/native-push";

const scope = { userId: "a", family_id: "one" };
const postMessage = vi.fn();
const registration = { enabled: true, environment: "sandbox", token: "ab01", bindingId: "device-1" };
beforeEach(() => {
  postMessage.mockReset();
  vi.stubGlobal("window", {
    location: { origin: "https://ourfamilycalendar.com" },
    webkit: { messageHandlers: { ofcPush: { postMessage } } },
  });
});
afterEach(() => vi.unstubAllGlobals());

it("fails quietly on unsupported builds, unrelated origins and rejected calls", async () => {
  postMessage.mockRejectedValueOnce(new Error("unavailable"));
  expect(await pushCommand("sync", scope)).toBeUndefined();
  window.location.origin = "https://ourfamilycalendar.com.example.org";
  await pushCommand("enable", scope);
  vi.stubGlobal("window", { location: { origin: "https://ourfamilycalendar.com" } });
  await pushCommand("sync", scope);
  expect(postMessage).toHaveBeenCalledTimes(1);
});

it("pulls the latest token for each opted-in device without assuming fixed length", async () => {
  for (const update of [registration, { ...registration, token: "ab012345" }, { ...registration, bindingId: "device-2", token: "cd02" }]) {
    postMessage.mockResolvedValueOnce(update);
    expect(await readPushRegistration(scope, () => scope)).toEqual({
      environment: "sandbox", token: update.token, bindingId: update.bindingId,
    });
  }
});

it("drops denied, invalid and stale replies even after same-account re-login", async () => {
  for (const reply of [{ ...registration, enabled: false }, { ...registration, token: "odd" }]) {
    postMessage.mockResolvedValueOnce(reply);
    expect(await readPushRegistration(scope, () => scope)).toBeUndefined();
  }
  let current: typeof scope | null = scope;
  postMessage.mockResolvedValueOnce(registration);
  const read = readPushRegistration(scope, () => current);
  current = { ...scope };
  expect(await read).toBeUndefined();
  current = null;
  expect(await readPushRegistration(scope, () => current)).toBeUndefined();
  expect(postMessage).toHaveBeenCalledTimes(3);
});

it.each([
  ["owner", "/activities"], ["caregiver", "/timesheet"], ["workspace", "/caregiver/timesheets"],
] as const)("drains a queued tap only into the %s screen", async (role, to) => {
  postMessage.mockResolvedValueOnce({ intent: "timesheets", url: "https://example.org", family_id: "other" });
  expect(await takePushTap(scope, role, () => true)).toEqual(role === "owner" ? { to, search: { tab: "timesheets" } } : role === "workspace" ? { to, search: { family_id: "one" } } : { to });
  expect(postMessage).toHaveBeenCalledWith({ op: "take", scope: "a:one" });
  expect(await takePushTap(scope, role, () => true)).toBeUndefined();
});

it("ignores arbitrary destinations and checks membership again after taking a tap", async () => {
  postMessage.mockResolvedValueOnce({ intent: "/auth" }).mockResolvedValueOnce({ intent: "timesheets" });
  expect(await takePushTap(scope, "owner", () => true)).toBeUndefined();
  let active = true;
  const tap = takePushTap(scope, "owner", () => active);
  active = false;
  expect(await tap).toBeUndefined();
});

it("advertises independent badge-only registration only with a capable bridge", async () => {
  postMessage.mockResolvedValueOnce({ ...registration, enabled: false, scheduleRouting: true, badgeEnabled: true });
  expect(await readPushRegistration(scope, () => scope)).toMatchObject({ routing: { alerts: false, badges: true } });
});

it("opens only a reauthorized notice for the current role, dropping stale and malformed taps", async () => {
  const notice = "aa695801-608b-4b55-ac1a-20766204f0ff";
  const authorize = vi.fn().mockResolvedValue(true);
  postMessage.mockResolvedValue({ intent: "schedule", notice, url: "/auth", family_id: "other", role: "owner" });
  expect(await takePushTap(scope, "owner", () => true, authorize)).toEqual({to:"/activities",search:{tab:"reviews",notice}});
  expect(await takePushTap(scope, "workspace", () => true, authorize)).toEqual({to:"/caregiver/timesheets",search:{notice}});
  expect(await takePushTap(scope, "caregiver", () => true, async () => false)).toBeUndefined();
  let live = true;
  expect(await takePushTap(scope, "owner", () => live, async () => { live=false; return true; })).toBeUndefined();
  postMessage.mockResolvedValueOnce({intent:"schedule",notice:"/auth"});
  expect(await takePushTap(scope, "owner", () => true, authorize)).toBeUndefined();
  expect(authorize).toHaveBeenCalledTimes(2);
});
