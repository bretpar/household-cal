import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  native: true,
  listener: undefined as ((event: string) => void) | undefined,
  getUser: vi.fn(),
  membership: vi.fn(),
}));

vi.mock("../src/integrations/supabase/client", () => ({
  supabase: { auth: {
    onAuthStateChange: (listener: (event: string) => void) => { state.listener = listener; },
    getUser: () => state.getUser(),
    getSession: async () => ({ data: { session: null } }),
  } },
}));
vi.mock("../src/lib/calendar.functions", () => ({ ensureFamilyMembership: () => state.membership() }));
vi.mock("../src/lib/native-auth", () => ({ isNativeApp: () => state.native }));
vi.mock("../src/lib/onboarding-calendar-session", () => ({ hasCalendarSetup: () => false }));

async function guard() {
  return import("../src/lib/auth-guard");
}
function emit(event: string) {
  if (!state.listener) throw new Error("Auth listener not registered");
  state.listener(event);
}

describe("native family sign-out guard navigation", () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal("window", {});
    state.native = true;
    state.listener = undefined;
    state.getUser.mockReset().mockResolvedValue({ data: { user: null }, error: null });
    state.membership.mockReset().mockResolvedValue({ family_id: "family", role: "owner" });
  });
  afterEach(() => vi.unstubAllGlobals());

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

  it("clears the welcome destination after signing back in", async () => {
    const { retryGuard } = await guard();
    emit("SIGNED_OUT");
    emit("SIGNED_IN");
    state.getUser.mockResolvedValueOnce({ data: { user: { id: "owner" } }, error: null });
    expect(await retryGuard("/today")).toEqual({ user: { id: "owner" }, family_id: "family" });
    expect(await retryGuard("/today")).toEqual({ redirectTo: "/auth" });
  });
});