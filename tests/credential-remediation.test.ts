import { describe, expect, it, vi } from "vitest";
import { remediateUntrustedPassword } from "../src/lib/credential-remediation.server";

function fake(opts: { tokenUser?: string | null; needs?: boolean; signOutError?: boolean; sessionState?: string } = {}) {
  const calls: string[] = [];
  const db = {
    auth: {
      getUser: async () => ({ data: { user: opts.tokenUser === null ? null : { id: opts.tokenUser ?? "u" } }, error: null }),
      admin: {
        updateUserById: vi.fn(async () => { calls.push("rotate"); return { error: null }; }),
        signOut: vi.fn(async () => { calls.push("signout"); return { error: opts.signOutError ? new Error("x") : null }; }),
      },
    },
    rpc: async (fn: string) => ({ data: fn === "session_trusted_for" ? (opts.sessionState ?? "remediate") : (opts.needs ?? true), error: null }),
    from: () => ({ insert: async () => { calls.push("record"); return { error: null }; } }),
  };
  return { db, calls };
}

describe("legacy password retirement", () => {
  it("retires the password, revokes all sessions, then records it once", async () => {
    const f = fake();
    await remediateUntrustedPassword(f.db, "u", "t");
    expect(f.calls).toEqual(["rotate", "signout", "record"]);
  });
  it("does nothing for a forged or foreign token", async () => {
    for (const tokenUser of [null, "someone-else"]) {
      const f = fake({ tokenUser });
      await remediateUntrustedPassword(f.db, "u", "t");
      expect(f.calls).toEqual([]);
    }
  });
  it("never resets an account that no longer needs it (no repeat resets)", async () => {
    const f = fake({ needs: false });
    await remediateUntrustedPassword(f.db, "u", "t");
    expect(f.calls).toEqual([]);
  });
  it("does not record trust when sessions could not be revoked", async () => {
    const f = fake({ signOutError: true });
    await expect(remediateUntrustedPassword(f.db, "u", "t")).rejects.toBeInstanceOf(Response);
    expect(f.calls).not.toContain("record");
  });
  it("records once when Auth already ended the session during the password change", async () => {
    const f = fake({ signOutError: true, sessionState: "revoked" });
    await remediateUntrustedPassword(f.db, "u", "t", "s");
    expect(f.calls).toEqual(["rotate", "signout", "record"]);
  });
});
