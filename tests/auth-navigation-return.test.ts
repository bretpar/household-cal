import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  component: undefined as (() => unknown) | undefined,
  effects: [] as (() => unknown)[],
  search: {} as Record<string, unknown>,
  navigate: vi.fn(),
  native: false,
  validateSearch: undefined as ((search: Record<string, unknown>) => Record<string, unknown>) | undefined,
}));

vi.mock("@tanstack/react-router", () => ({
  createFileRoute: () => (options: { component: () => unknown; validateSearch: (search: Record<string, unknown>) => Record<string, unknown> }) => {
    state.component = options.component;
    state.validateSearch = options.validateSearch;
    return { useSearch: () => state.search };
  },
  useNavigate: () => state.navigate,
}));
vi.mock("react", async importOriginal => ({
  ...await importOriginal<typeof import("react")>(),
  useEffect: (effect: () => unknown) => { state.effects.push(effect); },
  useRef: () => ({ current: null }),
  useState: (value: unknown) => [value, vi.fn()],
}));
vi.mock("../src/integrations/supabase/client", () => ({
  supabase: { auth: {
    getSession: async () => ({ data: { session: { user: { id: "verified-test-user" } } } }),
    onAuthStateChange: () => ({ data: { subscription: { unsubscribe: vi.fn() } } }),
  } },
}));
vi.mock("../src/integrations/lovable/index", () => ({ lovable: {} }));
vi.mock("../src/lib/native-auth", () => ({ isNativeApp: () => state.native, startNativeGoogleSignIn: vi.fn() }));

import "../src/routes/auth";

async function postSignIn(raw: unknown) {
  // Intentionally bypass validateSearch: reproduce merged, rejected raw state.
  state.search = { redirect: raw };
  if (!state.component) throw new Error("Auth page not registered");
  state.component();
  const effect = state.effects[0];
  if (!effect) throw new Error("Auth session effect not registered");
  effect();
  await Promise.resolve();
}

describe("post-sign-in navigation boundary", () => {
  beforeEach(() => { state.effects = []; state.navigate.mockClear(); state.native = false; });
  it("accepts welcome origin without changing the auth mode or deep-link destination", () => {
    if (!state.validateSearch) throw new Error("Auth search validator not registered");
    expect(state.validateSearch({ from: "welcome", redirect: "/timesheet?family_id=family-b&period=2026-11-02" })).toEqual({
      from: "welcome", redirect: "/timesheet?family_id=family-b&period=2026-11-02",
    });
    expect(state.validateSearch({ from: "https://evil.example" })).toEqual({});
  });
  it("bypasses welcome for an existing native session", async () => {
    state.native = true;
    await postSignIn(undefined);
    expect(state.navigate).toHaveBeenCalledExactlyOnceWith({ to: "/today", replace: true });
  });
  it("preserves a native session's timesheet return destination", async () => {
    state.native = true;
    const destination = "/timesheet?family_id=family-b&period=2026-11-02";
    await postSignIn(destination);
    expect(state.navigate).toHaveBeenCalledExactlyOnceWith({ href: destination, replace: true });
  });
  it.each([
    "https://evil.example/timesheet", "//evil.example/timesheet",
    "/%2fevil.example", "/%5cevil.example", "/\\evil.example",
    "javascript:alert(1)", "/timesheet\n//evil.example", "not-a-path", "", undefined,
  ])("sends rejected or absent raw redirect %s to Today", async raw => {
    await postSignIn(raw);
    expect(state.navigate).toHaveBeenCalledExactlyOnceWith({ to: "/today", replace: true });
  });
  it.each([
    "/timesheet?period=2026-11-02",
    "/timesheet?family_id=family-b&period=2026-11-02",
    "/caregiver/timesheets?family_id=family-b&period=2026-11-02",
    "/activities?tab=timesheets&timesheet=123e4567-e89b-42d3-a456-426614174000",
  ])("preserves validated timesheet destination %s", async destination => {
    await postSignIn(destination);
    expect(state.navigate).toHaveBeenCalledExactlyOnceWith({ href: destination, replace: true });
  });
});