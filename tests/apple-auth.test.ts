import { generateKeyPairSync } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { isAppleNativeSignInConfigured, isAppleNativeSignInEnabled, revokeAppleForDeletion, storeAppleAuthorization } from "../src/lib/apple-auth.server";

function appleIdToken(sub = "apple-sub") {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "ES256" })}.${part({ sub, aud: "com.ourfamilycalendar.app" })}.signature`;
}

function db(opts: {
  token?: string | null;
  sub?: string | null;
  queueError?: boolean;
  tokenSaveError?: boolean;
} = {}) {
  const log: string[] = [];
  const job = { status: "data_removed", attempt_id: "attempt-a" };
  let token = opts.token ? { user_id: "u", encrypted_refresh_token: opts.token } : null as null | Record<string, unknown>;
  let code = null as null | Record<string, unknown>;
  const chain = (table: string) => {
    const q: any = {
      select: () => q,
      eq: () => q,
      gt: () => q,
      lt: () => q,
      limit: () => q,
      maybeSingle: async () => {
        if (table === "account_deletion_jobs") return { data: job, error: null };
        if (table === "apple_auth_tokens") return { data: token, error: null };
        if (table === "apple_authorization_codes") return { data: code, error: null };
        return { data: null, error: null };
      },
      insert: async (row: Record<string, unknown>) => {
        log.push(`insert:${table}`);
        return { error: opts.queueError && table === "apple_token_revocations" ? { message: "queue unavailable" } : null };
      },
      upsert: async (row: Record<string, unknown>) => {
        log.push(`upsert:${table}`);
        if (opts.tokenSaveError && table === "apple_auth_tokens") return { error: { message: "token save unavailable" } };
        if (table === "apple_auth_tokens") token = row;
        if (table === "apple_authorization_codes") code = row;
        return { error: null };
      },
      update: (patch: Record<string, unknown>) => {
        log.push(`update:${table}`);
        if (table === "apple_authorization_codes" && code) code = { ...code, ...patch };
        return q;
      },
      delete: () => {
        log.push(`delete:${table}`);
        if (table === "apple_auth_tokens") token = null;
        if (table === "apple_authorization_codes") code = null;
        return q;
      },
    };
    return q;
  };
  return {
    log,
    hasCode: () => Boolean(code),
    db: {
      auth: { admin: { getUserById: async () => ({ data: { user: { identities: opts.sub ? [{ provider: "apple", identity_data: { sub: opts.sub } }] : [] } }, error: null }) } },
      from: chain,
    },
  };
}

const deps = (ok: boolean, body: object = {}) => ({
  encrypt: (s: string) => `e:${s}`,
  decrypt: (s: string) => s.replace(/^e:/, ""),
  fetch: async () => ({ ok, status: ok ? 200 : 500, json: async () => body }),
});

beforeAll(() => {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  process.env["APPLE_TEAM_ID"] = "team";
  process.env["APPLE_KEY_ID"] = "key";
  process.env["APPLE_PRIVATE_KEY"] = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  process.env["APPLE_CLIENT_ID"] = "com.ourfamilycalendar.app";
});

describe("Apple token revocation at deletion", () => {
  it("does nothing when the account has neither Apple identity nor token", async () => {
    const f = db({ token: null, sub: null });
    await expect(revokeAppleForDeletion(f.db as never, "u", "attempt-a", deps(true))).resolves.toEqual({ manual_revocation_required: false });
    expect(f.log).toEqual([]);
  });

  it("requests Apple's documented manual fallback when an Apple account has no token", async () => {
    const f = db({ token: null, sub: "apple-sub" });
    await expect(revokeAppleForDeletion(f.db as never, "u", "attempt-a", deps(true))).resolves.toEqual({ manual_revocation_required: true });
  });

  it("queues a durable retry when Apple refuses, then removes the user's token", async () => {
    const f = db({ token: "enc", sub: "apple-sub" });
    await revokeAppleForDeletion(f.db as never, "u", "attempt-a", deps(false));
    expect(f.log).toEqual(["insert:apple_token_revocations", "delete:apple_auth_tokens"]);
  });

  it("keeps the encrypted token and stops when the revocation queue cannot save it", async () => {
    const f = db({ token: "enc", sub: "apple-sub", queueError: true });
    await expect(revokeAppleForDeletion(f.db as never, "u", "attempt-a", deps(false))).rejects.toThrow("Could not save Apple revocation for retry");
    expect(f.log).toEqual(["insert:apple_token_revocations"]);
  });
});

describe("Apple authorization storage", () => {
  it("stores nothing when the caller has no linked Apple identity", async () => {
    const f = db({ sub: null });
    expect(await storeAppleAuthorization(f.db as never, "u", "code", deps(true))).toEqual({ stored: false });
    expect(f.log).toEqual([]);
  });

  it("encrypts and saves the code before exchange, then stores the refresh token", async () => {
    const f = db({ sub: "apple-sub" });
    const result = await storeAppleAuthorization(f.db as never, "u", "code", deps(true, { refresh_token: "refresh", id_token: appleIdToken() }));
    expect(result).toEqual({ stored: true });
    expect(f.log).toEqual(["upsert:apple_authorization_codes", "upsert:apple_auth_tokens", "delete:apple_authorization_codes"]);
    expect(f.hasCode()).toBe(false);
  });

  it("retains the durable code when Apple's exchange temporarily fails", async () => {
    const f = db({ sub: "apple-sub" });
    expect(await storeAppleAuthorization(f.db as never, "u", "code", deps(false))).toEqual({ stored: false });
    expect(f.log).toEqual(["upsert:apple_authorization_codes", "update:apple_authorization_codes"]);
    expect(f.hasCode()).toBe(true);
  });

  it("does not discard the code when the refresh-token save fails", async () => {
    const f = db({ sub: "apple-sub", tokenSaveError: true });
    await expect(storeAppleAuthorization(f.db as never, "u", "code", deps(true, { refresh_token: "refresh", id_token: appleIdToken() }))).rejects.toThrow("Could not save Apple authorization");
    expect(f.log).toEqual(["upsert:apple_authorization_codes", "upsert:apple_auth_tokens", "update:apple_authorization_codes"]);
    expect(f.hasCode()).toBe(true);
  });
});

describe("Apple production gate", () => {
  it("requires both the explicit gate and complete native configuration", () => {
    const priorGate = process.env["APPLE_NATIVE_SIGNIN_ENABLED"];
    const priorEncryption = process.env["APP_USER_CONNECTION_KEY_SECRET"];
    const priorClient = process.env["APPLE_CLIENT_ID"];
    try {
      delete process.env["APPLE_NATIVE_SIGNIN_ENABLED"];
      delete process.env["APP_USER_CONNECTION_KEY_SECRET"];
      process.env["APPLE_CLIENT_ID"] = "com.ourfamilycalendar.app";
      expect(isAppleNativeSignInEnabled()).toBe(false);
      expect(isAppleNativeSignInConfigured()).toBe(false);
      process.env["APPLE_NATIVE_SIGNIN_ENABLED"] = "true";
      process.env["APP_USER_CONNECTION_KEY_SECRET"] = "test-only";
      expect(isAppleNativeSignInEnabled()).toBe(true);
      expect(isAppleNativeSignInConfigured()).toBe(true);
      process.env["APPLE_CLIENT_ID"] = "wrong.bundle.id";
      expect(isAppleNativeSignInConfigured()).toBe(false);
    } finally {
      if (priorGate === undefined) delete process.env["APPLE_NATIVE_SIGNIN_ENABLED"]; else process.env["APPLE_NATIVE_SIGNIN_ENABLED"] = priorGate;
      if (priorEncryption === undefined) delete process.env["APP_USER_CONNECTION_KEY_SECRET"]; else process.env["APP_USER_CONNECTION_KEY_SECRET"] = priorEncryption;
      if (priorClient === undefined) delete process.env["APPLE_CLIENT_ID"]; else process.env["APPLE_CLIENT_ID"] = priorClient;
    }
  });
});
