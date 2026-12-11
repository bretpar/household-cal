import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ authorize: vi.fn(), save: vi.fn(), signIn: vi.fn(), getUser: vi.fn() }));
vi.mock("@capacitor/core", () => ({ registerPlugin: () => ({ authorize: mocks.authorize }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: { auth: { signInWithIdToken: mocks.signIn, getUser: mocks.getUser } } }));
vi.mock("@/lib/apple-auth.functions", () => ({ saveAppleAuthorization: mocks.save }));

import { retryNativeAppleAuthorization, startNativeAppleSignIn } from "../src/lib/native-apple-auth";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.authorize.mockResolvedValue({ identityToken: "identity", authorizationCode: "fresh-code" });
  mocks.signIn.mockResolvedValue({ error: null });
});

describe("fresh Apple authorization recovery", () => {
  it("keeps sign-in successful but requests recovery when Apple consumed a code and storage failed", async () => {
    mocks.save.mockResolvedValue({ stored: false, fresh_authorization_required: true });
    expect(await startNativeAppleSignIn()).toBe("authorization_required");
    expect(mocks.signIn).toHaveBeenCalledTimes(1);
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });

  it("opens a new native authorization sheet without signing in again or changing the OFC account", async () => {
    mocks.save.mockResolvedValue({ stored: true });
    expect(await retryNativeAppleAuthorization()).toBe(true);
    expect(mocks.authorize).toHaveBeenCalledTimes(1);
    expect(mocks.save).toHaveBeenCalledWith({ data: { code: "fresh-code" } });
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.getUser).not.toHaveBeenCalled();
  });

  it("leaves a durably queued temporary failure to the scheduler without resubmitting the same code", async () => {
    mocks.save.mockResolvedValue({ stored: false });
    expect(await startNativeAppleSignIn()).toBe("signed_in");
    expect(mocks.save).toHaveBeenCalledTimes(1);
  });
});