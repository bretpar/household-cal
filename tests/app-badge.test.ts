import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  native: true,
  scope: { userId: "owner-1", family_id: "family-1", role: "owner" } as { userId: string; family_id: string; role: string } | null,
  checkPermission: vi.fn(),
  requestPermission: vi.fn(),
  setCount: vi.fn(),
}));
vi.mock("@capacitor/core", () => ({ registerPlugin: () => state }));
vi.mock("@/lib/native-auth", () => ({ isNativeApp: () => state.native }));
vi.mock("@/lib/auth-guard", () => ({
  getVerifiedMembership: () => state.scope,
  subscribeVerifiedMembership: vi.fn(),
}));

import { reconcileAppBadge, setAppBadgePreference } from "@/lib/app-badge";

describe("absolute native timesheet badge reconciliation", () => {
  let storage: Map<string, string>;
  beforeEach(() => {
    vi.clearAllMocks();
    storage = new Map([["ofc-app-badge-enabled", "1"]]);
    state.native = true;
    state.scope = { userId: "owner-1", family_id: "family-1", role: "owner" };
    state.checkPermission.mockResolvedValue({ badge: "granted" });
    state.requestPermission.mockResolvedValue({ badge: "granted" });
    state.setCount.mockResolvedValue(undefined);
    vi.stubGlobal("window", { localStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    } });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("rechecks permission and reapplies an unchanged absolute count on each resume", async () => {
    await reconcileAppBadge(123, () => true);
    await reconcileAppBadge(123, () => true);
    expect(state.checkPermission).toHaveBeenCalledTimes(2);
    expect(state.setCount.mock.calls).toEqual([[{ count: 123 }], [{ count: 123 }]]);
  });

  it("clears on denial and restores the same count when permission is restored", async () => {
    state.checkPermission.mockResolvedValueOnce({ badge: "denied" });
    await reconcileAppBadge(7, () => true);
    await reconcileAppBadge(7, () => true);
    expect(state.setCount.mock.calls).toEqual([[{ count: 0 }], [{ count: 7 }]]);
  });

  it("clears when the local preference is disabled", async () => {
    storage.set("ofc-app-badge-enabled", "0");
    await reconcileAppBadge(7, () => true);
    expect(state.setCount).toHaveBeenCalledWith({ count: 0 });
  });

  it.each(["owner", "editor", "viewer"])("clears for an ineligible %s", async (role) => {
    state.scope = { userId: "other", family_id: "family-1", role };
    await reconcileAppBadge(7, () => true, false);
    expect(state.setCount).toHaveBeenCalledWith({ count: 0 });
  });

  it("applies the authorized action count for an eligible caregiver", async () => {
    state.scope = { userId: "caregiver-1", family_id: "family-1", role: "viewer" };
    await reconcileAppBadge(2, () => true);
    expect(state.setCount).toHaveBeenCalledWith({ count: 2 });
  });

  it.each(["sign-out", "household switch"])("discards an in-flight count after %s", async (change) => {
    state.checkPermission.mockImplementationOnce(async () => {
      state.scope = change === "sign-out" ? null : { userId: "owner-1", family_id: "family-2", role: "owner" };
      return { badge: "granted" };
    });
    await reconcileAppBadge(7, () => true);
    expect(state.setCount).not.toHaveBeenCalled();
  });

  it("discards an obsolete render's reconciliation", async () => {
    await reconcileAppBadge(7, () => false);
    expect(state.setCount).not.toHaveBeenCalled();
  });

  it("fails closed if system settings cannot be read", async () => {
    state.checkPermission.mockRejectedValueOnce(new Error("bridge unavailable"));
    await reconcileAppBadge(7, () => true);
    expect(state.setCount).toHaveBeenCalledWith({ count: 0 });
  });

  it("marks only an explicit badge opt-in as user initiated", async () => {
    expect(await setAppBadgePreference(true)).toBe("granted");
    expect(state.requestPermission).toHaveBeenCalledWith({ userInitiated: true });
  });

  it("defaults to enabled without prompting when system permission is already granted", async () => {
    storage.delete("ofc-app-badge-enabled");
    await reconcileAppBadge(7, () => true);
    expect(state.requestPermission).not.toHaveBeenCalled();
    expect(state.setCount).toHaveBeenCalledWith({ count: 7 });
  });

  it("never prompts on startup or resume for an eligible user", async () => {
    storage.delete("ofc-app-badge-enabled");
    state.checkPermission.mockResolvedValue({ badge: "prompt" });
    await reconcileAppBadge(7, () => true);
    await reconcileAppBadge(7, () => true);
    expect(state.requestPermission).not.toHaveBeenCalled();
    expect(state.setCount.mock.calls).toEqual([[{ count: 0 }], [{ count: 0 }]]);
  });

  it("does not automatically prompt after denial or an explicit opt-out", async () => {
    storage.delete("ofc-app-badge-enabled");
    state.checkPermission.mockResolvedValue({ badge: "denied" });
    await reconcileAppBadge(7, () => true);
    storage.set("ofc-app-badge-enabled", "0");
    state.checkPermission.mockResolvedValue({ badge: "prompt" });
    await reconcileAppBadge(7, () => true);
    expect(state.requestPermission).not.toHaveBeenCalled();
    expect(state.setCount.mock.calls).toEqual([[{ count: 0 }], [{ count: 0 }]]);
  });

  it("does not automatically prompt an ineligible user", async () => {
    storage.delete("ofc-app-badge-enabled");
    state.checkPermission.mockResolvedValue({ badge: "prompt" });
    await reconcileAppBadge(0, () => true, false);
    expect(state.requestPermission).not.toHaveBeenCalled();
    expect(state.setCount).toHaveBeenCalledWith({ count: 0 });
  });

  it("does not prompt on account switches", async () => {
    storage.delete("ofc-app-badge-enabled");
    state.checkPermission.mockResolvedValue({ badge: "prompt" });
    await reconcileAppBadge(7, () => true);
    state.scope = { userId: "owner-2", family_id: "family-2", role: "owner" };
    await reconcileAppBadge(3, () => true);
    expect(state.requestPermission).not.toHaveBeenCalled();
  });

  it("does not call native plugins on web", async () => {
    state.native = false;
    await reconcileAppBadge(7, () => true);
    expect(state.checkPermission).not.toHaveBeenCalled();
    expect(state.setCount).not.toHaveBeenCalled();
  });
});