import { CancelledError, type QueryClient } from "@tanstack/react-query";

/**
 * Write fence for caregiver range caches (private "caregiver-work" and "caregiver-connected").
 * Mirrors the owner calendar's genRef: every read captures the generation when it starts, and a
 * response that arrives after an edit, deletion, sync or access change is rejected, so a late
 * prefetch can neither restore a deleted shift nor mark obsolete data fresh.
 */
export function createRangeFence() {
  let generation = 0;
  return {
    current: () => generation,
    bump: () => ++generation,
    async run<T>(fetcher: () => Promise<T>): Promise<T> {
      const started = generation;
      const result = await fetcher();
      if (started !== generation) throw new CancelledError({ revert: true });
      return result;
    },
  };
}
export type RangeFence = ReturnType<typeof createRangeFence>;

const fences = new WeakMap<QueryClient, RangeFence>();
/** One fence per cache, shared by the workspace, onboarding and resume so every writer rejects the same late reads. */
export function rangeFenceFor(queryClient: QueryClient): RangeFence {
  let fence = fences.get(queryClient);
  if (!fence) { fence = createRangeFence(); fences.set(queryClient, fence); }
  return fence;
}

/** Reject in-flight reads (active or background prefetches), then mark every range stale. */
export async function invalidateFencedRanges(
  queryClient: QueryClient, fence: RangeFence, queryKey: readonly unknown[], options?: { throwOnError?: boolean },
) {
  fence.bump();
  await queryClient.cancelQueries({ queryKey });
  await queryClient.invalidateQueries({ queryKey }, options);
}
