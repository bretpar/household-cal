import { registerPlugin } from "@capacitor/core";

import { isNativeApp } from "@/lib/native-auth";

/** Display snapshots expire like the existing Today cache; fresh server data remains authoritative. */
export const NATIVE_CALENDAR_CACHE_TTL_MS = 3 * 24 * 60 * 60 * 1000;
const MAX_PAYLOAD_CHARS = 5_000_000;
const FORBIDDEN_PAYLOAD_KEY = /token|secret|password|timesheet_entries|timesheet_notifications|timesheet_frequency|timesheet_anchor|timesheet_emails_enabled|timesheets_enabled|paid_hours|paid_note|hourly_rate|rate_cents/i;

export interface NativeCalendarCacheScope {
  userId: string;
  familyId: string;
  role: string | null;
  /** Canonical caregiver permission generation/signature, or a fixed household/private scope. */
  accessScope: string;
}

interface SnapshotOptions extends NativeCalendarCacheScope {
  snapshotId: string;
}

interface CalendarCachePlugin {
  offlineSession(options: Partial<NativeCalendarCacheScope> & { grant?: string }): Promise<void>;
  offlineDrop(options: { grant: string; stream: string }): Promise<void>;
  offlineSave(options: { grant: string; stream: string; request: number; zone: string; signature: string; days: string }): Promise<void>;
  readSnapshot(options: SnapshotOptions): Promise<{ payload?: unknown; savedAt?: unknown; expiresAt?: unknown } | void>;
  replaceSnapshot(options: SnapshotOptions & { payload: string; ttlMs: number }): Promise<void>;
  deleteSnapshot(options: SnapshotOptions): Promise<void>;
  deleteScope(options: NativeCalendarCacheScope): Promise<void>;
  deleteHousehold(options: { userId: string; familyId: string }): Promise<void>;
  clear(): Promise<void>;
}

const CalendarCache = registerPlugin<CalendarCachePlugin>("CalendarCache");

function bridgeScope(scope: NativeCalendarCacheScope, snapshotId?: string): SnapshotOptions | NativeCalendarCacheScope | null {
  if (
    !scope.userId || scope.userId.length > 128 ||
    !scope.familyId || scope.familyId.length > 256 ||
    (scope.role?.length ?? 0) > 64 ||
    !scope.accessScope || scope.accessScope.length > 16_384 ||
    (snapshotId !== undefined && (!snapshotId || snapshotId.length > 256))
  ) return null;
  const base = { ...scope, role: scope.role ?? "" };
  return snapshotId === undefined ? base : { ...base, snapshotId };
}

/** Reject credentials, Timesheet records, non-JSON values and cycles before anything reaches disk. */
function assertDisplayPayload(value: unknown): asserts value is Record<string, unknown> {
  const seen = new Set<object>();
  const visit = (item: unknown, depth: number): void => {
    if (item === null || typeof item === "string" || typeof item === "boolean") return;
    if (typeof item === "number" && Number.isFinite(item)) return;
    if (!item || typeof item !== "object" || depth > 20 || seen.has(item)) throw new Error("Invalid calendar display data");
    seen.add(item);
    if (Array.isArray(item)) item.forEach(child => visit(child, depth + 1));
    else {
      const prototype = Object.getPrototypeOf(item);
      if (prototype !== Object.prototype && prototype !== null) throw new Error("Invalid calendar display data");
      for (const [key, child] of Object.entries(item)) {
        if (FORBIDDEN_PAYLOAD_KEY.test(key)) throw new Error("Sensitive calendar cache field");
        visit(child, depth + 1);
      }
    }
    seen.delete(item);
  };
  visit(value, 0);
  if (Array.isArray(value)) throw new Error("Calendar display data must be an object");
}

function nativeSupported(): boolean {
  return typeof window !== "undefined" && isNativeApp();
}

export async function readNativeCalendarSnapshot<T extends Record<string, unknown> = Record<string, unknown>>(
  scope: NativeCalendarCacheScope,
  snapshotId: string,
): Promise<{ data: T; savedAt: number } | null> {
  if (!nativeSupported()) return null;
  const options = bridgeScope(scope, snapshotId);
  if (!options || !("snapshotId" in options)) return null;
  try {
    const result = await CalendarCache.readSnapshot(options);
    if (!result) return null;
    const { payload, savedAt, expiresAt } = result;
    if (
      typeof payload !== "string" || typeof savedAt !== "number" || typeof expiresAt !== "number" ||
      !Number.isFinite(savedAt) || !Number.isFinite(expiresAt) || expiresAt <= Date.now() || savedAt > expiresAt
    ) {
      await CalendarCache.deleteSnapshot(options).catch(() => {});
      return null;
    }
    try {
      const data: unknown = JSON.parse(payload);
      assertDisplayPayload(data);
      return { data: data as T, savedAt };
    } catch {
      await CalendarCache.deleteSnapshot(options).catch(() => {});
      return null;
    }
  } catch {
    return null;
  }
}

/** Atomically replaces one window; separate snapshot IDs hold Today and all four warm months. */
export async function replaceNativeCalendarSnapshot(
  scope: NativeCalendarCacheScope,
  snapshotId: string,
  data: Record<string, unknown>,
): Promise<boolean> {
  if (!nativeSupported()) return false;
  const options = bridgeScope(scope, snapshotId);
  if (!options || !("snapshotId" in options)) return false;
  try {
    assertDisplayPayload(data);
    const payload = JSON.stringify(data);
    if (payload.length > MAX_PAYLOAD_CHARS) return false;
    await CalendarCache.replaceSnapshot({ ...options, payload, ttlMs: NATIVE_CALENDAR_CACHE_TTL_MS });
    return true;
  } catch {
    return false;
  }
}

export async function deleteNativeCalendarSnapshot(scope: NativeCalendarCacheScope, snapshotId: string): Promise<void> {
  if (!nativeSupported()) return;
  const options = bridgeScope(scope, snapshotId);
  if (!options || !("snapshotId" in options)) return;
  await CalendarCache.deleteSnapshot(options).catch(() => {});
}

/** Deletes every warm window for one exact role/caregiver permission scope. */
export async function deleteNativeCalendarScope(scope: NativeCalendarCacheScope): Promise<void> {
  if (!nativeSupported()) return;
  const options = bridgeScope(scope);
  if (!options || "snapshotId" in options) return;
  await CalendarCache.deleteScope(options).catch(() => {});
}

/** Session teardown clears all users; household loss preserves unrelated authorized households/private work. */
export async function clearNativeCalendarCache(scope?: { userId: string; familyId: string }): Promise<void> {
  if (!nativeSupported()) return;
  if (scope) await CalendarCache.deleteHousehold(scope).catch(() => {});
  else await CalendarCache.clear().catch(() => {});
}

// The viewer reads only inside native recovery. Never return the offline
// projection to the hosted app or hydrate an editable query with it.
export function offlineCalendarBridge() {
  return nativeSupported() ? CalendarCache : undefined;
}
