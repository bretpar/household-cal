import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { calendarRefresh, importFamilies } from "@/lib/google/calendar-refresh";
import { googleSyncIssue } from "@/lib/google/sync-status";
import type { SyncSettings } from "@/lib/google.functions";

const family = crypto.randomUUID(), other = crypto.randomUUID();
const hint = () => ({family_id: family, import_id: crypto.randomUUID(), completed_at: new Date().toISOString()});
beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console,"info").mockImplementation(() => {}); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

function setup() {
  const refresh = vi.fn(async (_reason: string) => {});
  const check = vi.fn(async () => ({applied:0}));
  let live = true;
  return {refresh, check, leave: () => {live=false;},
    ...calendarRefresh({families:[family], current:()=>live,refresh,check})};
}

it("coalesces imports and discards invalid, repeated, cross-family and late signals without Google polling", async () => {
  const a = setup(), first = hint(), last = hint();
  expect(importFamilies([family, family, "caregiver:private", "invalid,filter"])).toEqual([family]);
  a.signal({...first,family_id:other});
  a.signal({...first,import_id:"private data"});
  await vi.advanceTimersByTimeAsync(300);
  expect(a.refresh).not.toHaveBeenCalled();
  a.signal(first); a.signal(last);
  await vi.advanceTimersByTimeAsync(300);
  expect(a.refresh).toHaveBeenCalledWith("import");
  expect(console.info).toHaveBeenCalledWith("[google-timing]",expect.objectContaining({stage:"client_refresh",importId:last.import_id}));
  a.signal(last);
  await vi.advanceTimersByTimeAsync(300);
  a.signal(hint()); a.leave();
  await vi.advanceTimersByTimeAsync(300);
  expect(a.refresh).toHaveBeenCalledOnce();
  expect(a.check).not.toHaveBeenCalled();
});

it("deduplicates native and browser reconnects, rechecks OFC immediately and again after a changed pull", async () => {
  const a = setup();
  a.check.mockResolvedValueOnce({applied:1});
  await Promise.all([a.wake("online"),a.wake("online")]);
  expect(a.refresh.mock.calls.flat()).toEqual(["online","pull"]);
  await vi.advanceTimersByTimeAsync(2000);
  await a.wake("online");
  expect(a.check).toHaveBeenCalledOnce();
  expect(a.refresh).toHaveBeenCalledTimes(3);
  await vi.advanceTimersByTimeAsync(15000);
  await a.wake("online");
  expect(a.check).toHaveBeenCalledTimes(2);
});

it("recovers after a failed open check and fences callbacks on logout", async () => {
  const a = setup();
  a.check.mockRejectedValueOnce(new Error("offline"));
  await a.wake("open");
  expect(a.refresh).toHaveBeenCalledWith("pull");
  a.check.mockImplementationOnce(async () => { a.stop(); return {applied:1}; });
  await a.wake("online");
  expect(a.refresh.mock.calls.flat()).toEqual(["pull","online"]);
  expect(a.check).toHaveBeenCalledTimes(2);
});

it("shows intervention even without source diagnostics, and never calls ordinary pending work a failure", () => {
  const c = {status:"connected",pending_outbound:true} as NonNullable<SyncSettings["connection"]>;
  expect(googleSyncIssue(c,[])).toBeNull();
  expect(googleSyncIssue({...c,outbound_needs_attention:true},[])).toContain("attention");
  expect(googleSyncIssue({...c,status:"disconnected"},[])).toContain("Reconnect");
  expect(googleSyncIssue({...c,manual_sync_error:"Retry"},[])).toBe("Retry");
});

it("defers hidden-window imports until visible without increasing polling", async () => {
  const refresh = vi.fn(async () => {});
  let visible = false;
  const a = calendarRefresh({families:[family],current:()=>true,visible:()=>visible,refresh});
  a.signal(hint());
  await vi.advanceTimersByTimeAsync(30000);
  expect(refresh).not.toHaveBeenCalled();
  visible = true;
  a.flush();
  await vi.advanceTimersByTimeAsync(300);
  expect(refresh).toHaveBeenCalledOnce();
});
