import { describe, expect, it, vi } from "vitest";
import { cleanupCaregiverGoogleForDeletion } from "../src/lib/caregiver-account-cleanup.server";

function fixture(status: string, remaining = true, jobStatus = "data_removed") {
  const patches: Record<string, unknown>[] = [];
  const filters: [string, unknown][] = [];
  const connection = { calendar_id: "calendar", status, connection_key_ciphertext: status === "disconnected" ? "" : "test-only" };
  const job = { user_id: "u", status: jobStatus, attempt_id: "a1" };
  const db = {
    from: (table: string) => {
      const chain: any = {
        select: () => chain,
        eq: (key: string, value: unknown) => { if (table === "account_deletion_jobs") filters.push([key, value]); return chain; },
        or: () => chain,
        update: (patch: Record<string, unknown>) => { patches.push(patch); return chain; },
        maybeSingle: async () => ({ data: table === "caregiver_google_connections" ? connection : job, error: null }),
        limit: async () => ({ data: remaining ? [{ shift_id: "shift" }] : [], error: null }),
      };
      return chain;
    },
    rpc: vi.fn(async () => ({ data: null, error: null })),
  };
  const sync = vi.fn(async () => {});
  const revoke = vi.fn(async () => {});
  return { db, sync, revoke, patches, filters, job };
}

describe("bounded caregiver account deletion cleanup", () => {
  it("refuses before the household deletion committed or for another attempt", async () => {
    const pending = fixture("connected", false, "pending");
    await expect(cleanupCaregiverGoogleForDeletion("u", "a1", pending)).rejects.toThrow();
    const other = fixture("connected", false);
    await expect(cleanupCaregiverGoogleForDeletion("u", "stale", other)).rejects.toThrow();
    for (const f of [pending, other]) { expect(f.db.rpc).not.toHaveBeenCalled(); expect(f.revoke).not.toHaveBeenCalled(); expect(f.patches).toEqual([]); }
  });
  it("does not require disconnected caregivers with remote copies to reconnect", async () => {
    const f = fixture("disconnected");
    expect(await cleanupCaregiverGoogleForDeletion("u", "a1", f)).toBe(1);
    expect(f.sync).not.toHaveBeenCalled();
    expect(f.revoke).not.toHaveBeenCalled();
    expect(f.patches).toContainEqual({ personal_google_cleanup_finished: true, personal_google_cleanup_attempt_id: "a1", google_revoke_failures: 1 });
    expect(f.filters).toContainEqual(["user_id", "u"]);
    expect(f.filters).toContainEqual(["status", "data_removed"]); expect(f.filters).toContainEqual(["attempt_id", "a1"]);
  });

  it("preserves authorized remote shift removal and revocation", async () => {
    const f = fixture("connected", false);
    expect(await cleanupCaregiverGoogleForDeletion("u", "a1", f)).toBe(0);
    expect(f.db.rpc).toHaveBeenCalledWith("prepare_caregiver_google_deletion", { _user: "u", _attempt_id: "a1" });
    expect(f.sync).toHaveBeenCalledWith("u", expect.any(Function));
    expect(f.revoke).toHaveBeenCalledTimes(1);
  });

  it("completes the bounded attempt even when remote sync never responds", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture("connected");
      const sync = vi.fn(() => new Promise<void>(() => {}));
      const cleanup = cleanupCaregiverGoogleForDeletion("u", "a1", { ...f, sync, timeoutMs: 8000 });
      await vi.advanceTimersByTimeAsync(8000);
      expect(await cleanup).toBe(1);
      expect(f.revoke).toHaveBeenCalledTimes(1);
      expect(f.patches[0]).toMatchObject({ personal_google_cleanup_finished: true });
    } finally { vi.useRealTimers(); }
  });

  it("reports copies when authorized cleanup fails without blocking local completion", async () => {
    const f = fixture("connected");
    f.db.rpc.mockResolvedValueOnce({ data: null, error: { message: "Google unavailable" } } as any);
    expect(await cleanupCaregiverGoogleForDeletion("u", "a1", f)).toBe(1);
    expect(f.revoke).toHaveBeenCalledTimes(1);
  });
  it("rejects a superseded attempt after connection lookup before preparation or revocation", async () => {
    const f = fixture("connected");
    const from = f.db.from;
    f.db.from = (table: string) => {
      const chain = from(table);
      if (table === "caregiver_google_connections") {
        const read = chain.maybeSingle;
        chain.maybeSingle = async () => { const value = await read(); f.job.attempt_id = "replacement"; return value; };
      }
      return chain;
    };
    await expect(cleanupCaregiverGoogleForDeletion("u", "a1", f)).rejects.toThrow("not committed");
    expect(f.db.rpc).not.toHaveBeenCalled();
    expect(f.sync).not.toHaveBeenCalled();
    expect(f.revoke).not.toHaveBeenCalled();
    expect(f.patches).toEqual([]);
  });

  it("does not initiate sync or revoke when the attempt changes during preparation", async () => {
    const f = fixture("connected");
    f.db.rpc.mockImplementationOnce(async () => { f.job.attempt_id = "replacement"; return { data: null, error: null }; });
    await expect(cleanupCaregiverGoogleForDeletion("u", "a1", f)).rejects.toThrow("not committed");
    expect(f.sync).not.toHaveBeenCalled();
    expect(f.revoke).not.toHaveBeenCalled();
    expect(f.patches).toEqual([]);
  });

  it("checks the active attempt inside sync before every destructive delivery", async () => {
    const f = fixture("connected");
    const remoteDelete = vi.fn();
    const sync = vi.fn(async (_user: string, assertActive: () => Promise<void>) => {
      f.job.attempt_id = "replacement";
      await assertActive();
      remoteDelete();
    });
    await expect(cleanupCaregiverGoogleForDeletion("u", "a1", { ...f, sync })).rejects.toThrow("not committed");
    expect(remoteDelete).not.toHaveBeenCalled();
    expect(f.revoke).not.toHaveBeenCalled();
    expect(f.patches).toEqual([]);
  });

  it("stops timed-out sync continuations before they can start another destructive delivery", async () => {
    vi.useFakeTimers();
    try {
      const f = fixture("connected");
      let guard!: () => Promise<void>;
      const sync = vi.fn(async (_user: string, assertActive: () => Promise<void>) => { guard = assertActive; await new Promise<void>(() => {}); });
      const cleanup = cleanupCaregiverGoogleForDeletion("u", "a1", { ...f, sync });
      await vi.advanceTimersByTimeAsync(8000);
      expect(await cleanup).toBe(1);
      await expect(guard()).rejects.toThrow("cleanup stopped");
    } finally { vi.useRealTimers(); }
  });

});