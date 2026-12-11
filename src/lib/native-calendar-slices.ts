import type { QueryClient, QueryKey } from "@tanstack/react-query";

import {
  deleteNativeCalendarSnapshot,
  readNativeCalendarSnapshot,
  replaceNativeCalendarSnapshot,
  type NativeCalendarCacheScope,
} from "@/lib/native-calendar-cache";

export const nativeCalendarSnapshotId = (from: string, to: string) => `${from}..${to}`;

interface NativeSliceOptions<T extends Record<string, unknown>> {
  queryClient: QueryClient;
  queryKey: QueryKey;
  scope: NativeCalendarCacheScope;
  snapshotId: string;
  isCurrent: () => boolean;
  validate: (data: Record<string, unknown>) => boolean;
  revive?: (data: Record<string, unknown>) => T;
}

/** Restores only while online and authorized; the stale timestamp forces a quiet server refresh. */
export async function restoreNativeCalendarSlice<T extends Record<string, unknown>>({
  queryClient, queryKey, scope, snapshotId, isCurrent, validate, revive,
}: NativeSliceOptions<T>): Promise<number | null> {
  if (navigator.onLine === false || !isCurrent() || queryClient.getQueryData(queryKey) !== undefined) return null;
  const hit = await readNativeCalendarSnapshot(scope, snapshotId);
  if (!hit || !isCurrent() || !navigator.onLine || queryClient.getQueryData(queryKey) !== undefined) return null;
  if (!validate(hit.data)) {
    await deleteNativeCalendarSnapshot(scope, snapshotId);
    return null;
  }
  const data = revive ? revive(hit.data) : hit.data as T;
  // Positive so covering-window adoption works; old enough to force immediate revalidation.
  queryClient.setQueryData(queryKey, data, { updatedAt: 1 });
  return hit.savedAt;
}

/** Only fresh, fenced server responses call this. A late write is removed instead of becoming reusable. */
export async function persistNativeCalendarSlice(options: {
  scope: NativeCalendarCacheScope;
  snapshotId: string;
  data: Record<string, unknown>;
  isCurrent: () => boolean;
}): Promise<void> {
  const { scope, snapshotId, data, isCurrent } = options;
  if (!isCurrent()) return;
  const saved = await replaceNativeCalendarSnapshot(scope, snapshotId, data);
  if (saved && !isCurrent()) await deleteNativeCalendarSnapshot(scope, snapshotId);
}
