import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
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
  it("saving babysitter access rejects pending inactive months without changing private work", async () => {
    // Execute the dialog's actual shared refresh body without mounting its UI/server imports.
    const source = readFileSync("src/components/BabysitterAccessDialog.tsx", "utf8");
    const body = source.match(/export function invalidateAccessQueries\([^\n]+\) \{([\s\S]*?)\n\}/)?.[1];
    if (!body) throw new Error("Missing babysitter access invalidation body");
    const invalidateAccess = new Function("queryClient", "invalidateFencedRanges", "rangeFenceFor", "BABYSITTER_SETUP_KEY", "IS_CAREGIVER_KEY", "FAMILY_BUNDLE_KEY", body);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const key = ["caregiver-connected", "u1", "2027-02-01", "2027-03-01"];
    const privateKey = ["caregiver-work", "u1", "2027-02-01", "2027-03-01"];
    qc.setQueryData(privateKey, { shifts: ["private-shift"] });
    const old = deferred<{ events: string[] }>();
    const fence = rangeFenceFor(qc);
    const generation = fence.current();
    const prefetch = qc.prefetchQuery({ queryKey: key, queryFn: () => fence.run(() => old.p), staleTime: 60_000 });
    await invalidateAccess(qc, invalidateFencedRanges, rangeFenceFor, ["babysitter-setup"], ["is-caregiver"], ["family-bundle"]);
    old.release({ events: ["no-longer-permitted"] });
    await prefetch;
    expect(fence.current()).toBeGreaterThan(generation);
    expect(qc.getQueryData(key)).toBeUndefined();
    expect(qc.getQueryState(key)?.dataUpdatedAt).toBe(0);
    expect(qc.getQueryData(privateKey)).toEqual({ shifts: ["private-shift"] });
    await qc.fetchQuery({ queryKey: key, queryFn: () => fence.run(async () => ({ events: ["permitted"] })), staleTime: 60_000 });
    expect(qc.getQueryData(key)).toEqual({ events: ["permitted"] });
    qc.clear();
  });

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
