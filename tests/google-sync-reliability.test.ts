import { describe, expect, it, vi, afterEach } from "vitest";
import { classifyGoogleFailure, sourceSyncPatch } from "@/lib/google/mapping";
import { assertGoogleSyncRunner, completeGoogleReconciliation, GoogleSyncLeaseLost, withGoogleSyncRunner } from "@/lib/google/runner.server";

// No network, real calendars, or database rows are used.
afterEach(() => vi.restoreAllMocks());
describe("Google temporary failures", () => {
  it.each(["rateLimitExceeded", "userRateLimitExceeded", "quotaExceeded", "dailyLimitExceeded"])('treats structured 403 %s as temporary', (reason) => {
    expect(classifyGoogleFailure(403, JSON.stringify({ error: { errors: [{ reason }] } }))).toBe("transient");
  });
  it.each([429, 500, 502, 503, 504])("keeps HTTP %s retryable even with misleading auth text", (status) => {
    expect(classifyGoogleFailure(status, '{"error":{"message":"credentials service unavailable"}}')).toBe("transient");
  });
  it("never pauses a temporarily throttled calendar", () => {
    expect(sourceSyncPatch({ outcome: "transient", reason: "rateLimitExceeded", failureCount: 1, now: "2026-12-02T00:00:00Z" })).toEqual({ sync_error: "rateLimitExceeded", sync_failure_count: 2 });
  });
});
describe("server-owned sync attempts", () => {
  it("does not execute or finalize when another runner owns the attempt", async () => {
    const db = { rpc: vi.fn().mockResolvedValue({ data: [], error: null }) };
    const work = vi.fn();
    expect(await withGoogleSyncRunner(db, "family", work, "attempt")).toEqual({ skipped: "sync_in_progress" });
    expect(work).not.toHaveBeenCalled();
    expect(db.rpc).toHaveBeenCalledTimes(1);
  });
  it("persists actual reconciliation failure with the claimed token", async () => {
    const db = { rpc: vi.fn().mockResolvedValue({ data: true, error: null }).mockResolvedValueOnce({ data: [{ token: "owned" }], error: null }) };
    await withGoogleSyncRunner(db, "family", async () => ({ unsynced: 1 }), "attempt");
    expect(db.rpc).toHaveBeenLastCalledWith("finish_google_sync_runner", expect.objectContaining({ _token: "owned", _attempt_id: "attempt", _error: expect.stringContaining("reconciliation") }));
  });
  it("an expired lease cannot continue its remote work", async () => {
    const db = { rpc: vi.fn().mockImplementation(async (name: string) => ({ data: name === "claim_google_sync_runner" ? [{ token: "expired" }] : false, error: null })) };
    const next = vi.fn();
    await expect(withGoogleSyncRunner(db, "family", async () => { await assertGoogleSyncRunner(); next(); return {}; }, "attempt")).rejects.toBeInstanceOf(GoogleSyncLeaseLost);
    expect(next).not.toHaveBeenCalled();
    expect(db.rpc).toHaveBeenLastCalledWith("finish_google_sync_runner", expect.objectContaining({ _token: "expired", _error: expect.any(String) }));
  });
  it("does not report account success when the authoritative completion rejects it", async () => {
    const db = { rpc: vi.fn().mockImplementation(async (name: string) => ({ data: name === "claim_google_sync_runner" ? [{ token: "owned" }] : name !== "complete_google_reconciliation", error: null })) };
    const result = await withGoogleSyncRunner(db, "family", async () => ({ unsynced: await completeGoogleReconciliation() ? 0 : 1 }), "attempt");
    expect(result).toEqual({ unsynced: 1 });
    expect(db.rpc).toHaveBeenLastCalledWith("finish_google_sync_runner", expect.objectContaining({ _error: expect.any(String) }));
  });
});
