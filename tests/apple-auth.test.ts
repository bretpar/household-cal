import { generateKeyPairSync } from "node:crypto";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { AUTHORIZATION_CODE_TTL_MS, retryAppleAuthorizations, isAppleNativeSignInConfigured, isAppleNativeSignInEnabled, revokeAppleForDeletion, storeAppleAuthorization } from "../src/lib/apple-auth.server";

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
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    let patch: Record<string, unknown> | null = null;
    let removing = false;
    const execute = () => {
      let row = table === "account_deletion_jobs" ? { user_id: "u", ...job } : table === "apple_auth_tokens" ? token : code;
      if (row && !filters.every((f) => f(row!))) row = null;
      if (patch && row && table === "apple_authorization_codes") code = row = { ...row, ...patch };
      if (removing && row) {
        if (table === "apple_auth_tokens") token = null;
        if (table === "apple_authorization_codes") code = null;
      }
      return { data: row, error: null };
    };
    const q: any = {
      select: () => q,
      eq: (key: string, value: unknown) => { filters.push((r) => r[key] === value); return q; },
      gt: (key: string, value: string) => { filters.push((r) => String(r[key]) > value); return q; },
      lt: (key: string, value: string | number) => { filters.push((r) => typeof value === "number" ? Number(r[key]) < value : String(r[key]) < value); return q; },
      or: () => { filters.push((r) => r["last_error"] !== "fresh_authorization_required"); return q; },
      order: () => q,
      limit: () => q,
      maybeSingle: async () => execute(),
      then: (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(execute()).then(resolve, reject),
      insert: async (row: Record<string, unknown>) => {
        log.push(`insert:${table}`);
        if (table === "apple_authorization_codes") code = row;
        return { error: opts.queueError && table === "apple_token_revocations" ? { message: "queue unavailable" } : null };
      },
      upsert: async (row: Record<string, unknown>) => {
        log.push(`upsert:${table}`);
        if (opts.tokenSaveError && table === "apple_auth_tokens") return { error: { message: "token save unavailable" } };
        if (table === "apple_auth_tokens") token = row;
        return { error: null };
      },
      update: (value: Record<string, unknown>) => { log.push(`update:${table}`); patch = value; return q; },
      delete: () => { log.push(`delete:${table}`); removing = true; return q; },
    };
    // List queries expose rows, while writes expose their matching singleton.
    const originalThen = q.then;
    q.limit = () => {
      q.then = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) => originalThen((r: any) => resolve({ ...r, data: r.data ? [{ user_id: "u" }] : [] }), reject);
      return q;
    };
    return q;
  };
  return {
    log,
    hasCode: () => Boolean(code),
    code: () => code,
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
    expect(f.log).toEqual(["insert:apple_authorization_codes", "update:apple_authorization_codes", "upsert:apple_auth_tokens", "delete:apple_authorization_codes"]);
    expect(f.hasCode()).toBe(false);
  });

  it("retains the durable code when Apple's exchange temporarily fails", async () => {
    const f = db({ sub: "apple-sub" });
    expect(await storeAppleAuthorization(f.db as never, "u", "code", deps(false))).toEqual({ stored: false });
    expect(f.log).toEqual(["insert:apple_authorization_codes", "update:apple_authorization_codes", "update:apple_authorization_codes"]);
    expect(f.hasCode()).toBe(true);
  });

  it("requests fresh authorization without discarding the code when token storage fails", async () => {
    const f = db({ sub: "apple-sub", tokenSaveError: true });
    await expect(storeAppleAuthorization(f.db as never, "u", "code", deps(true, { refresh_token: "refresh", id_token: appleIdToken() }))).resolves.toEqual({ stored: false, fresh_authorization_required: true });
    expect(f.log).toEqual(["insert:apple_authorization_codes", "update:apple_authorization_codes", "upsert:apple_auth_tokens", "update:apple_authorization_codes"]);
    expect(f.hasCode()).toBe(true);
  });
});

describe("Apple short-window retry and fresh authorization", () => {
  it("keeps the original five-minute expiry and retries on the next minute", async () => {
    vi.useFakeTimers();
    try {
      const f = db({ sub: "apple-sub" });
      const fail = deps(false);
      await storeAppleAuthorization(f.db as never, "u", "code", fail);
      const expiry = f.code()?.["expires_at"];
      expect(Date.parse(String(expiry)) - Date.now()).toBe(AUTHORIZATION_CODE_TTL_MS);
      await vi.advanceTimersByTimeAsync(60_000);
      const fetch = vi.fn(fail.fetch);
      await storeAppleAuthorization(f.db as never, "u", "code", { ...fail, fetch });
      expect(f.code()?.["expires_at"]).toBe(expiry);
      expect(f.code()?.["attempts"]).toBe(2);
      await vi.advanceTimersByTimeAsync(60_000);
      const success = deps(true, { refresh_token: "refresh", id_token: appleIdToken() });
      expect(await retryAppleAuthorizations(f.db as never, success)).toEqual({ stored: 1, failed: 0 });
      expect(f.hasCode()).toBe(false);
    } finally { vi.useRealTimers(); }
  });

  it("never exchanges a code beyond its original validity window", async () => {
    vi.useFakeTimers();
    try {
      const f = db({ sub: "apple-sub" });
      await storeAppleAuthorization(f.db as never, "u", "code", deps(false));
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      const fetch = vi.fn(deps(false).fetch);
      expect(await storeAppleAuthorization(f.db as never, "u", "code", { ...deps(false), fetch })).toEqual({ stored: false, fresh_authorization_required: true });
      expect(fetch).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("does not re-exchange a consumed code and recovers with a fresh code on the same user", async () => {
    const opts = { sub: "apple-sub", tokenSaveError: true };
    const f = db(opts);
    const success = deps(true, { refresh_token: "refresh", id_token: appleIdToken() });
    expect(await storeAppleAuthorization(f.db as never, "u", "old-code", success)).toEqual({ stored: false, fresh_authorization_required: true });
    const fetch = vi.fn(success.fetch);
    expect(await storeAppleAuthorization(f.db as never, "u", "old-code", { ...success, fetch })).toEqual({ stored: false, fresh_authorization_required: true });
    expect(fetch).not.toHaveBeenCalled();
    opts.tokenSaveError = false;
    expect(await storeAppleAuthorization(f.db as never, "u", "fresh-code", { ...success, fetch })).toEqual({ stored: true });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("turns Apple's consumed-code refusal into a fresh authorization request", async () => {
    const f = db({ sub: "apple-sub" });
    expect(await storeAppleAuthorization(f.db as never, "u", "code", deps(false, { error: "invalid_grant" }))).toEqual({ stored: false, fresh_authorization_required: true });
    expect(f.hasCode()).toBe(true);
  });

  it("caps legacy ten-minute records at five minutes instead of exchanging an expired code", async () => {
    vi.useFakeTimers();
    try {
      const f = db({ sub: "apple-sub" });
      await storeAppleAuthorization(f.db as never, "u", "code", deps(false));
      const row = f.code();
      if (!row) throw new Error("Missing fixture code");
      row["expires_at"] = new Date(Date.now() + 10 * 60_000).toISOString();
      await vi.advanceTimersByTimeAsync(5 * 60_000);
      const fetch = vi.fn(deps(false).fetch);
      expect(await storeAppleAuthorization(f.db as never, "u", "code", { ...deps(false), fetch })).toEqual({ stored: false, fresh_authorization_required: true });
      expect(fetch).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it("allows only one simultaneous claimant to exchange a code", async () => {
    const f = db({ sub: "apple-sub" });
    let release!: () => void;
    const waiting = new Promise<void>((resolve) => { release = resolve; });
    const success = deps(true, { refresh_token: "refresh", id_token: appleIdToken() });
    const fetch = vi.fn(async () => { await waiting; return success.fetch(); });
    const first = storeAppleAuthorization(f.db as never, "u", "code", { ...success, fetch });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    expect(await storeAppleAuthorization(f.db as never, "u", "code", { ...success, fetch })).toEqual({ stored: false });
    release();
    expect(await first).toEqual({ stored: true });
    expect(fetch).toHaveBeenCalledTimes(1);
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
