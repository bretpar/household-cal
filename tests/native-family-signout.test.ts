import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  native: true,
  listener: undefined as ((event: string, session: { user: { id: string } } | null) => void) | undefined,
  offlineSession: vi.fn(async () => {}),
  getUser: vi.fn(),
  getSession: vi.fn(),
  membership: vi.fn(),
  membershipsRead: vi.fn(),
}));

vi.mock("../src/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      onAuthStateChange: (listener: (event: string, session: { user: { id: string } } | null) => void) => { state.listener = listener; },
      getUser: () => state.getUser(),
      getSession: () => state.getSession(),
    },
    from: () => state.membershipsRead(),
  },
}));
vi.mock("../src/lib/native-calendar-cache", () => ({ offlineCalendarBridge: () => state.native ? state : undefined }));
vi.mock("../src/lib/calendar.functions", () => ({ ensureFamilyMembership: () => state.membership() }));
vi.mock("../src/lib/native-auth", () => ({ isNativeApp: () => state.native }));
vi.mock("../src/lib/onboarding-calendar-session", () => ({ hasCalendarSetup: () => false }));

async function guard() {
  return import("../src/lib/auth-guard");
}
function emit(event: string, userId?: string) {
  if (!state.listener) throw new Error("Auth listener not registered");
  state.listener(event, userId ? { user: { id: userId } } : null);
}

describe("native family sign-out guard navigation", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("window", { location: { pathname: "/today" } });
    state.native = true;
    state.listener = undefined;
    state.getUser.mockReset().mockResolvedValue({ data: { user: null }, error: null });
    state.getSession.mockReset().mockResolvedValue({ data: { session: null } });
    state.membership.mockReset().mockResolvedValue({ family_id: "family", role: "owner" });
    state.membershipsRead.mockReset().mockReturnValue({
      select: () => ({ eq: () => ({ limit: async () => ({ data: [{ family_id: "family" }], error: null }) }) }),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it.each(["SIGNED_OUT", "SIGNED_IN"])("detaches the verified push binding on %s with a changed identity", async event => {
    const postMessage = vi.fn().mockRejectedValue(new Error("service unavailable"));
    vi.stubGlobal("window", {
      location: { pathname: "/today", origin: "https://ourfamilycalendar.com" },
      addEventListener: vi.fn(), removeEventListener: vi.fn(),
      webkit: { messageHandlers: { ofcPush: { postMessage } } },
    });
    const access_token = `test.${btoa(JSON.stringify({ sub: "owner", session_id: "session-1" }))}.test`;
    state.getSession.mockResolvedValue({ data: { session: { user: { id: "owner" }, access_token } } });
    const { retryGuard } = await guard();
    state.getUser.mockResolvedValueOnce({ data: { user: { id: "owner" } }, error: null });
    expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
    expect(postMessage).toHaveBeenCalledWith({ op: "sync", scope: "owner:family:session-1", badges: "0" });
    expect(state.offlineSession).toHaveBeenLastCalledWith(expect.objectContaining({ userId: "owner", familyId: "family" }));
    emit(event, event === "SIGNED_IN" ? "other" : undefined);
    expect(state.offlineSession).toHaveBeenLastCalledWith({});
    expect(postMessage).toHaveBeenLastCalledWith({ op: "clear", scope: "" });
  });

  it("keeps family and caregiver rechecks on welcome after native sign-out", async () => {
    const { retryGuard } = await guard();
    emit("SIGNED_OUT");
    for (const path of ["/preferences", "/family", "/caregiver/settings"]) {
      expect(await retryGuard(path)).toEqual({ redirectTo: "/" });
    }
  });

  it("discards an in-flight family check and returns welcome after sign-out", async () => {
    const { resolveGuard } = await guard();
    let finish: ((value: { data: { user: null }; error: null }) => void) | undefined;
    state.getUser.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const pending = resolveGuard("/preferences");
    await vi.waitFor(() => expect(finish).toBeTypeOf("function"));
    emit("SIGNED_OUT");
    if (!finish) throw new Error("Family verification did not start");
    finish({ data: { user: null }, error: null });
    expect(await pending).toEqual({ redirectTo: "/" });
  });

  it("preserves web sign-out's authentication destination", async () => {
    state.native = false;
    const { retryGuard } = await guard();
    emit("SIGNED_OUT");
    expect(await retryGuard("/preferences")).toEqual({ redirectTo: "/auth" });
  });

  it("preserves cold signed-out native deep-link authentication", async () => {
    const { resolveGuard } = await guard();
    emit("INITIAL_SESSION");
    expect(await resolveGuard("/activities")).toEqual({ redirectTo: "/auth" });
  });

  it("clears verified access when revocation is confirmed without an auth event", async () => {
    const { retryGuard, getVerifiedMembership } = await guard();
    const { subscribeAccessLoss } = await import("../src/lib/access-loss");
    state.native = false;
    state.getUser.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
    expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
    const losses: { kind: string; userId: string | null }[] = [];
    const unsubscribe = subscribeAccessLoss(loss => losses.push(loss));
    state.membership.mockRejectedValueOnce(new Error("unauthorized"));
    state.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 401 } });
    expect(await retryGuard("/today")).toEqual({ redirectTo: "/auth" });
    expect(getVerifiedMembership()).toBeNull();
    expect(losses).toEqual([{ kind: "session", userId: "owner" }]);
    unsubscribe();
  });

  it("reports only the removed household after a successful membership response", async () => {
    const { retryGuard } = await guard();
    const { subscribeAccessLoss } = await import("../src/lib/access-loss");
    state.native = false;
    state.getUser.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
    expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
    const losses: unknown[] = [];
    const unsubscribe = subscribeAccessLoss(loss => losses.push(loss));
    state.membership.mockResolvedValue({ family_id: null, role: null, independent_caregiver: false, unified_caregiver: false });
    expect(await retryGuard("/today")).toEqual({ redirectTo: "/onboarding" });
    expect(losses).toEqual([{ kind: "household", userId: "owner", familyId: "family" }]);
    unsubscribe();
  });

  it("keeps verified data through transient membership and Auth failures", async () => {
    const { retryGuard, getVerifiedMembership } = await guard();
    const { subscribeAccessLoss } = await import("../src/lib/access-loss");
    state.native = false;
    state.getSession.mockResolvedValue({ data: { session: { user: { id: "owner" } } } });
    expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
    const losses: unknown[] = [];
    const unsubscribe = subscribeAccessLoss(loss => losses.push(loss));
    state.membership.mockRejectedValue(new TypeError("fetch failed"));
    state.getUser.mockRejectedValue(new TypeError("fetch failed"));
    expect(await retryGuard("/today")).toEqual({ accessError: true });
    expect(getVerifiedMembership()).toEqual({ userId: "owner", family_id: "family", role: "owner" });
    expect(losses).toEqual([]);
    unsubscribe();
  });

  it("treats a returned transient session-read error as uncertain, not revoked", async () => {
    const { retryGuard, getVerifiedMembership } = await guard();
    const { subscribeAccessLoss } = await import("../src/lib/access-loss");
    state.native = false;
    state.getSession.mockResolvedValue({ data: { session: { user: { id: "owner" } } } });
    expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
    const losses: unknown[] = [];
    const unsubscribe = subscribeAccessLoss(loss => losses.push(loss));
    state.membership.mockRejectedValueOnce(new TypeError("fetch failed"));
    state.getUser.mockResolvedValueOnce({ data: { user: null }, error: { status: 500 } });
    state.getSession.mockResolvedValueOnce({ data: { session: null }, error: { status: 500 } });
    expect(await retryGuard("/today")).toEqual({ accessError: true });
    expect(getVerifiedMembership()).toEqual({ userId: "owner", family_id: "family", role: "owner" });
    expect(losses).toEqual([]);
    unsubscribe();
  });

  describe.each(["startup", "fallback", "cached"] as const)("%s session-read errors", (path) => {
    const cases = [
      ["returned retryable", false, { status: 500 }],
      ["thrown retryable", true, new TypeError("fetch failed")],
      ["returned definitive", false, { status: 403, code: "session_not_found" }],
      ["thrown definitive", true, { status: 403, code: "session_not_found" }],
    ] as const;
    it.each(cases)("%s", async (label, thrown, error) => {
      const definitive = label.endsWith("definitive");
      const { retryGuard, resolveGuard, getVerifiedMembership } = await guard();
      const { subscribeAccessLoss } = await import("../src/lib/access-loss");
      state.native = false;
      state.getSession.mockResolvedValue({ data: { session: { user: { id: "owner" } } } });
      expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
      const losses: { kind: string }[] = [];
      const unsubscribe = subscribeAccessLoss(loss => losses.push(loss as { kind: string }));
      const fail = () => thrown ? Promise.reject(error) : Promise.resolve({ data: { session: null }, error });
      if (path === "fallback") {
        state.getSession.mockResolvedValueOnce({ data: { session: { user: { id: "owner" } } } });
        state.getSession.mockImplementation(fail);
      } else state.getSession.mockImplementation(fail);
      state.membership.mockRejectedValue(new TypeError("fetch failed"));
      state.getUser.mockRejectedValue(new TypeError("fetch failed"));
      const result = path === "cached" ? await resolveGuard("/today") : await retryGuard("/today");
      if (definitive) {
        expect(result).toEqual({ redirectTo: "/auth" });
        expect(getVerifiedMembership()).toBeNull();
        expect(losses.some(l => l.kind === "session")).toBe(true);
      } else {
        expect(result).toEqual({ accessError: true });
        expect(getVerifiedMembership()).toEqual({ userId: "owner", family_id: "family", role: "owner" });
        expect(losses).toEqual([]);
      }
      unsubscribe();
    });
  });

  it("retains verified membership while a repeated same-user sign-in re-verifies", async () => {
    const { resolveGuard, retryGuard, getVerifiedMembership } = await guard();
    state.native = false;
    state.getSession.mockResolvedValue({ data: { session: { user: { id: "owner" } } } });
    expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
    let finish: ((value: { family_id: string; role: string }) => void) | undefined;
    state.membership.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    emit("SIGNED_IN", "owner");
    expect(getVerifiedMembership()).toEqual({ userId: "owner", family_id: "family", role: "owner" });
    const pending = resolveGuard("/today");
    if (!finish) throw new Error("Same-user re-verification did not start");
    expect(getVerifiedMembership()).toEqual({ userId: "owner", family_id: "family", role: "owner" });
    finish({ family_id: "family", role: "owner" });
    expect(await pending).toEqual({ user: { id: "owner" }, family_id: "family" });
    expect(state.membership).toHaveBeenCalledTimes(2);
  });

  it("clears verified membership immediately when the signed-in user changes", async () => {
    const { retryGuard, getVerifiedMembership } = await guard();
    state.native = false;
    state.getSession.mockResolvedValue({ data: { session: { user: { id: "owner" } } } });
    expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
    emit("SIGNED_IN", "other");
    expect(getVerifiedMembership()).toBeNull();
  });

  it("clears the welcome destination after signing back in", async () => {
    const { retryGuard } = await guard();
    emit("SIGNED_OUT");
    emit("SIGNED_IN");
    state.getUser.mockResolvedValueOnce({ data: { user: { id: "owner" } }, error: null });
    expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
    expect(await retryGuard("/today")).toEqual({ redirectTo: "/auth" });
  });

  it("never lets an older delayed success restore membership after a newer check finds none", async () => {
    const { retryGuard, resolveGuard, getVerifiedMembership } = await guard();
    state.native = false;
    state.getSession.mockResolvedValue({ data: { session: { user: { id: "owner" } } } });
    let releaseOld!: (v: unknown) => void;
    state.membership.mockImplementationOnce(() => new Promise(r => { releaseOld = r; }));
    const older = resolveGuard("/today");
    await vi.waitFor(() => expect(releaseOld).toBeDefined());
    state.membership.mockResolvedValue({ family_id: null, role: null });
    expect(await retryGuard("/today")).toEqual({ redirectTo: "/onboarding" });
    expect(getVerifiedMembership()).toBeNull();
    releaseOld({ family_id: "family", role: "owner" });
    expect(await older).toEqual({ redirectTo: "/onboarding" });
    expect(getVerifiedMembership()).toBeNull();
    expect(await resolveGuard("/today")).toEqual({ redirectTo: "/onboarding" });
  });

  it("clears retained membership when verification and its fallback both fail", async () => {
    const { retryGuard, getVerifiedMembership } = await guard();
    state.native = false;
    state.getSession.mockResolvedValue({ data: { session: { user: { id: "owner" } } } });
    expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
    state.membership.mockRejectedValue(new Error("denied"));
    state.getUser.mockResolvedValue({ data: { user: { id: "owner" } }, error: null });
    state.membershipsRead.mockReturnValue({
      select: () => ({ eq: () => ({ limit: async () => ({ data: null, error: new Error("read failed") }) }) }),
    });
    expect(await retryGuard("/today")).toEqual({ accessError: true });
    expect(getVerifiedMembership()).toBeNull();
    state.membership.mockResolvedValue({ family_id: "family", role: "owner" });
    expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
  });
});
