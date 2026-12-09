import { afterEach, describe, expect, it } from "vitest";
import { assertGuestMayCreateHousehold, assertNotGuest, isGuestOnboardingEnabled } from "../src/lib/guest-access.server";

const admin = (isAnon: boolean | null, households = 0) => ({
  auth: { admin: { getUserById: async () => (isAnon === null ? { data: { user: null }, error: new Error("x") } : { data: { user: { is_anonymous: isAnon } }, error: null }) } },
  from: () => ({ select: () => ({ eq: async () => ({ count: households, error: null }) }) }),
});

afterEach(() => { delete process.env.GUEST_ONBOARDING_ENABLED; });

describe("guest access", () => {
  it("gate is off unless explicitly enabled", () => {
    expect(isGuestOnboardingEnabled()).toBe(false);
    process.env.GUEST_ONBOARDING_ENABLED = "true";
    expect(isGuestOnboardingEnabled()).toBe(true);
  });
  it("blocks guests from restricted features, using Auth's record even when claims omit it", async () => {
    await expect(assertNotGuest("u", {}, admin(true))).rejects.toThrow(/Secure your account/);
    await expect(assertNotGuest("u", { is_anonymous: true }, admin(false))).rejects.toThrow();
    await expect(assertNotGuest("u", {}, admin(false))).resolves.toBeUndefined();
  });
  it("fails closed when account status cannot be read", async () => {
    await expect(assertNotGuest("u", {}, admin(null))).rejects.toThrow(/verify account status/);
  });
  it("guests get one household and only while the gate is on", async () => {
    await expect(assertGuestMayCreateHousehold("u", {}, admin(true))).rejects.toThrow();
    process.env.GUEST_ONBOARDING_ENABLED = "true";
    await expect(assertGuestMayCreateHousehold("u", {}, admin(true))).resolves.toBeUndefined();
    await expect(assertGuestMayCreateHousehold("u", {}, admin(true, 1))).rejects.toThrow(/one private household/);
    await expect(assertGuestMayCreateHousehold("u", {}, admin(false, 5))).resolves.toBeUndefined();
  });
});
