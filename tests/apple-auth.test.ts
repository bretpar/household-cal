import { describe, expect, it } from "vitest";
import { revokeAppleForDeletion, storeAppleAuthorization } from "../src/lib/apple-auth.server";

function db(opts: { token?: string | null; sub?: string | null } = {}) {
  const log: string[] = [];
  const chain = (table: string) => {
    const q: any = {
      select: () => q, eq: () => q, lt: () => q, limit: () => q,
      maybeSingle: async () => ({ data: opts.token ? { encrypted_refresh_token: opts.token } : null, error: null }),
      insert: async () => { log.push(`insert:${table}`); return { error: null }; },
      upsert: async () => { log.push(`upsert:${table}`); return { error: null }; },
      delete: () => { log.push(`delete:${table}`); return q; },
    };
    return q;
  };
  return {
    log,
    db: {
      auth: { admin: { getUserById: async () => ({ data: { user: { identities: opts.sub ? [{ provider: "apple", identity_data: { sub: opts.sub } }] : [] } }, error: null }) } },
      from: chain,
    },
  };
}
const deps = (ok: boolean) => ({ encrypt: (s: string) => `e:${s}`, decrypt: (s: string) => s, fetch: async () => ({ ok, status: ok ? 200 : 500, json: async () => ({}) }) });

describe("Apple token revocation at deletion", () => {
  it("does nothing and never blocks when no Apple token exists", async () => {
    const f = db({ token: null });
    await expect(revokeAppleForDeletion(f.db as never, "u", deps(true))).resolves.toBeUndefined();
    expect(f.log).toEqual([]);
  });
  it("queues a durable retry when Apple refuses, then removes the user's token", async () => {
    process.env["APPLE_TEAM_ID"] = ""; // client secret throws -> treated as a failed revoke
    const f = db({ token: "enc" });
    await revokeAppleForDeletion(f.db as never, "u", deps(false));
    expect(f.log).toEqual(["insert:apple_token_revocations", "delete:apple_auth_tokens"]);
  });
});

describe("Apple authorization storage", () => {
  it("stores nothing when the caller has no linked Apple identity", async () => {
    const f = db({ sub: null });
    expect(await storeAppleAuthorization(f.db as never, "u", "code", deps(true))).toEqual({ stored: false });
    expect(f.log).toEqual([]);
  });
});
