import { describe, expect, it } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { createRangeFence, invalidateFencedRanges } from "../src/lib/caregiver-range-fence";

describe("caregiver range fence", () => {
  it("a late background prefetch cannot restore a deleted shift or mark old data fresh", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const fence = createRangeFence();
    const key = ["caregiver-work", "u1", "2026-12-01", "2027-01-01"];
    let release!: (v: { shifts: string[] }) => void;
    const stale = new Promise<{ shifts: string[] }>(r => { release = r; });
    // Inactive prefetch started before the deletion; its server snapshot still has the shift.
    const prefetch = qc.prefetchQuery({ queryKey: key, queryFn: () => fence.run(() => stale), staleTime: 60_000 });
    await invalidateFencedRanges(qc, fence, ["caregiver-work", "u1"]); // deletion committed
    release({ shifts: ["deleted-shift"] });
    await prefetch;
    expect(qc.getQueryData(key)).toBeUndefined();
    expect(await fence.run(async () => ({ shifts: [] }))).toEqual({ shifts: [] });
  });
});

import { rangeFenceFor } from "../src/lib/caregiver-range-fence";
const deferred = <T,>() => { let release!: (v: T) => void; const p = new Promise<T>(r => { release = r; }); return { p, release }; };

describe("shared caregiver range fence", () => {
  it("resume after a sync change rejects a pending inactive month prefetch", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = ["caregiver-connected", "u1", "2027-02-01", "2027-03-01"];
    const old = deferred<{ events: string[] }>();
    const prefetch = qc.prefetchQuery({ queryKey: key, queryFn: () => rangeFenceFor(qc).run(() => old.p), staleTime: 60_000 });
    await invalidateFencedRanges(qc, rangeFenceFor(qc), ["caregiver-connected", "u1"]); // resume refresh
    old.release({ events: ["obsolete"] });
    await prefetch;
    expect(qc.getQueryData(key)).toBeUndefined();
  });

  it("onboarding completion rejects a pending private prefetch with the old setup status", async () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = ["caregiver-work", "u1", "2026-12-01", "2027-01-01"];
    const old = deferred<{ onboarding_finished_at: string | null }>();
    // Workspace prefetch started with this client; onboarding uses the same shared fence.
    const prefetch = qc.prefetchQuery({ queryKey: key, queryFn: () => rangeFenceFor(qc).run(() => old.p), staleTime: 60_000 });
    await invalidateFencedRanges(qc, rangeFenceFor(qc), ["caregiver-work"]);
    old.release({ onboarding_finished_at: null });
    await prefetch;
    expect(qc.getQueryData(key)).toBeUndefined();
    expect(rangeFenceFor(qc)).toBe(rangeFenceFor(qc));
  });
});
