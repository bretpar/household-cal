import { describe, expect, it } from "vitest";
import { finalizeVerification, proveEmail, startVerification } from "../src/lib/account-verification.server";

function setup(user: Record<string, any>) {
  const state = { user: { id: "u", is_anonymous: true, app_metadata: {}, ...user } as any };
  const sent: Record<string, string>[] = [];
  const db = {
    rpc: async () => ({ data: true, error: null }),
    auth: { admin: {
      getUserById: async () => ({ data: { user: state.user }, error: null }),
      updateUserById: async (_: string, a: { app_metadata: Record<string, unknown> }) => { state.user = { ...state.user, app_metadata: a.app_metadata }; return { error: null }; },
    } },
  };
  const deps = { db, secret: "test", send: async (_to: string, d: Record<string, string>) => { sent.push(d); return true; } };
  return { state, sent, deps };
}

describe("Secure My Account verification", () => {
  it("a six-digit code proves the mailbox; a wrong code does not", async () => {
    const f = setup({});
    await startVerification(f.deps, "u", " Me@Example.com ");
    const code = f.sent[0]!.code!;
    expect(code).toMatch(/^\d{6}$/);
    await expect(proveEmail(f.deps, "u", { code: code === "000000" ? "111111" : "000000" })).rejects.toThrow();
    expect(await proveEmail(f.deps, "u", { code })).toEqual({ email: "me@example.com" });
  });

  it("the link fallback proves the mailbox only with its own token", async () => {
    const f = setup({});
    await startVerification(f.deps, "u", "me@example.com");
    const token = decodeURIComponent(f.sent[0]!.verifyUrl!.split("token=")[1]!);
    await expect(proveEmail(f.deps, "u", { token: token.replace(/.$/, "x") })).rejects.toThrow();
    expect(await proveEmail(f.deps, "u", { token })).toEqual({ email: "me@example.com" });
  });

  it("is_anonymous turning false alone never verifies", async () => {
    const f = setup({ is_anonymous: false, email: "other@example.com", email_confirmed_at: "x", app_metadata: { ofc_guest: true } });
    await expect(finalizeVerification(f.deps, "u")).rejects.toThrow();
    expect(f.state.user.app_metadata.ofc_verified_at).toBeUndefined();
  });

  it("verifies only when Auth shows the proved, confirmed email on the same account", async () => {
    const f = setup({});
    await startVerification(f.deps, "u", "me@example.com");
    await proveEmail(f.deps, "u", { code: f.sent[0]!.code! });
    f.state.user = { ...f.state.user, is_anonymous: false, email: "different@example.com", email_confirmed_at: "x" };
    expect(await finalizeVerification(f.deps, "u")).toMatchObject({ verified: false });
    f.state.user = { ...f.state.user, email: "me@example.com" };
    expect(await finalizeVerification(f.deps, "u")).toMatchObject({ verified: true });
    expect(f.state.user.app_metadata.ofc_verified_at).toEqual(expect.any(String));
  });

  it("locks after five wrong codes", async () => {
    const f = setup({});
    await startVerification(f.deps, "u", "me@example.com");
    const wrong = f.sent[0]!.code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) await expect(proveEmail(f.deps, "u", { code: wrong })).rejects.toThrow();
    await expect(proveEmail(f.deps, "u", { code: f.sent[0]!.code! })).rejects.toThrow(/Too many attempts/);
  });
});
