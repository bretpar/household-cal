import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ read: vi.fn(), replace: vi.fn(), remove: vi.fn() }));
vi.mock("@/lib/native-calendar-cache", () => ({
  readNativeCalendarSnapshot: state.read,
  replaceNativeCalendarSnapshot: state.replace,
  deleteNativeCalendarSnapshot: state.remove,
}));

import { persistNativeCalendarSlice, restoreNativeCalendarSlice } from "@/lib/native-calendar-slices";

const scope = { userId: "u1", familyId: "f1", role: "viewer", accessScope: "current-permissions" };
const key = ["caregiver-connected", "u1", "from", "to"];
const snapshotId = "from..to";

beforeEach(() => {
  vi.stubGlobal("navigator", { onLine: true });
  state.read.mockReset();
  state.replace.mockReset().mockResolvedValue(true);
  state.remove.mockReset().mockResolvedValue(undefined);
});

describe("verified native calendar slices", () => {
  it("restores a matching authorized slice as stale without replacing newer in-memory data", async () => {
    const client = new QueryClient();
    state.read.mockResolvedValue({ data: { permission_signature: scope.accessScope, events: ["cached"] }, savedAt: 123 });
    const savedAt = await restoreNativeCalendarSlice({
      queryClient: client, queryKey: key, scope, snapshotId, isCurrent: () => true,
      validate: data => data["permission_signature"] === scope.accessScope,
    });
    expect(savedAt).toBe(123);
    expect(client.getQueryData(key)).toEqual({ permission_signature: scope.accessScope, events: ["cached"] });
    expect(client.getQueryState(key)?.dataUpdatedAt).toBe(1);
    client.setQueryData(key, { events: ["fresh-server"] });
    await restoreNativeCalendarSlice({ queryClient: client, queryKey: key, scope, snapshotId, isCurrent: () => true, validate: () => true });
    expect(client.getQueryData(key)).toEqual({ events: ["fresh-server"] });
    expect(state.read).toHaveBeenCalledTimes(1);
    client.clear();
  });

  it("rejects a snapshot whose caregiver visibility signature is not current", async () => {
    const client = new QueryClient();
    state.read.mockResolvedValue({ data: { permission_signature: "old-permissions", events: ["not-authorized"] }, savedAt: 123 });
    await expect(restoreNativeCalendarSlice({
      queryClient: client, queryKey: key, scope, snapshotId, isCurrent: () => true,
      validate: data => data["permission_signature"] === scope.accessScope,
    })).resolves.toBeNull();
    expect(client.getQueryData(key)).toBeUndefined();
    expect(state.remove).toHaveBeenCalledWith(scope, snapshotId);
    client.clear();
  });

  it("does not restore a late read after invalidation or while offline", async () => {
    const client = new QueryClient();
    let release!: (value: { data: Record<string, unknown>; savedAt: number }) => void;
    state.read.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    let current = true;
    const pending = restoreNativeCalendarSlice({ queryClient: client, queryKey: key, scope, snapshotId, isCurrent: () => current, validate: () => true });
    current = false;
    release({ data: { events: ["obsolete"] }, savedAt: 123 });
    await expect(pending).resolves.toBeNull();
    expect(client.getQueryData(key)).toBeUndefined();
    state.read.mockClear();
    vi.stubGlobal("navigator", { onLine: false });
    await restoreNativeCalendarSlice({ queryClient: client, queryKey: key, scope, snapshotId, isCurrent: () => true, validate: () => true });
    expect(state.read).not.toHaveBeenCalled();
    client.clear();
  });

  it("deletes a persistent write that completes after its response generation is invalidated", async () => {
    let release!: (value: boolean) => void;
    state.replace.mockImplementation(() => new Promise(resolve => { release = resolve; }));
    let current = true;
    const pending = persistNativeCalendarSlice({ scope, snapshotId, data: { events: ["obsolete"] }, isCurrent: () => current });
    current = false;
    release(true);
    await pending;
    expect(state.remove).toHaveBeenCalledWith(scope, snapshotId);
  });
});
