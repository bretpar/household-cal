import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@/lib/google.functions", () => ({ syncNow: vi.fn(), getManualSyncAttempt: vi.fn(), getSyncSettings: vi.fn() }));
import { syncNow, getManualSyncAttempt, getSyncSettings } from "@/lib/google.functions";
import { requestManualGoogleSync } from "@/lib/manual-google-sync";
const start = vi.mocked(syncNow), status = vi.mocked(getManualSyncAttempt), settings = vi.mocked(getSyncSettings);
beforeEach(() => { vi.resetAllMocks(); start.mockRejectedValue(new Error("Lost response")); });
afterEach(() => vi.restoreAllMocks());
describe("lost manual sync response", () => {
  it.each(["queued", "running", "succeeded", "failed"])("recovers an authoritative %s attempt instead of claiming a start failure", async (state) => {
    status.mockResolvedValue({ id: "accepted", status: state, error: state === "failed" ? "Reconciliation failed" : null });
    expect(await requestManualGoogleSync()).toEqual({ accepted: true, attempt_id: "accepted" });
    expect(start).toHaveBeenCalledTimes(1);
    expect(settings).not.toHaveBeenCalled();
  });
  it("distinguishes unconfirmed status from a queue failure", async () => {
    status.mockRejectedValue(new Error("Offline"));
    await expect(requestManualGoogleSync()).rejects.toThrow("Could not confirm sync status");
    expect(start).toHaveBeenCalledTimes(1);
  });
  it("checks the exact client request when recovering a completed coalesced attempt", async () => {
    const request = "00000000-0000-4000-8000-000000000001";
    vi.spyOn(crypto, "randomUUID").mockReturnValueOnce(request);
    status.mockResolvedValue({ id: "coalesced-completed", status: "succeeded", error: null });
    expect(await requestManualGoogleSync()).toEqual({ accepted: true, attempt_id: "coalesced-completed" });
    expect(start).toHaveBeenCalledWith({ data: { initial: false, attempt_id: request } });
    expect(status).toHaveBeenCalledWith({ data: { attempt_id: request } });
    expect(settings).not.toHaveBeenCalled();
  });
  it("reports a queue failure only after confirming no durable attempt exists", async () => {
    status.mockResolvedValue(null);
    settings.mockResolvedValue({ connection: null } as Awaited<ReturnType<typeof getSyncSettings>>);
    await expect(requestManualGoogleSync()).rejects.toThrow("Couldn’t queue sync");
    expect(status).toHaveBeenCalledTimes(1);
    expect(settings).toHaveBeenCalledTimes(1);
  });
});
