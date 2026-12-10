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
