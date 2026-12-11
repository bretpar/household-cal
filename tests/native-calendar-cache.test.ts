import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  native: true,
  readSnapshot: vi.fn(),
  replaceSnapshot: vi.fn(),
  deleteSnapshot: vi.fn(),
  deleteScope: vi.fn(),
  deleteHousehold: vi.fn(),
  clear: vi.fn(),
}));

vi.mock("@capacitor/core", () => ({
  registerPlugin: () => ({
    readSnapshot: state.readSnapshot,
    replaceSnapshot: state.replaceSnapshot,
    deleteSnapshot: state.deleteSnapshot,
    deleteScope: state.deleteScope,
    deleteHousehold: state.deleteHousehold,
    clear: state.clear,
  }),
}));
vi.mock("@/lib/native-auth", () => ({ isNativeApp: () => state.native }));

import {
  clearNativeCalendarCache,
  deleteNativeCalendarScope,
  deleteNativeCalendarSnapshot,
  readNativeCalendarSnapshot,
  replaceNativeCalendarSnapshot,
} from "@/lib/native-calendar-cache";
import { clearProtectedHouseholdData, clearProtectedSessionData } from "@/lib/protected-data-cleanup";

const scope = { userId: "user-a", familyId: "family-a", role: "viewer", accessScope: "permission-v1" };
const otherScope = { ...scope, accessScope: "permission-v2" };

beforeEach(() => {
  vi.stubGlobal("window", {});
  state.native = true;
  state.readSnapshot.mockReset().mockResolvedValue(undefined);
  state.replaceSnapshot.mockReset().mockResolvedValue(undefined);
  state.deleteSnapshot.mockReset().mockResolvedValue(undefined);
  state.deleteScope.mockReset().mockResolvedValue(undefined);
  state.deleteHousehold.mockReset().mockResolvedValue(undefined);
  state.clear.mockReset().mockResolvedValue(undefined);
});

describe("native calendar cache foundation", () => {
  it("keeps reads and replacements bound to exact user, household, role, access scope and window", async () => {
    state.readSnapshot.mockResolvedValue({ payload: '{"events":[]}', savedAt: 100, expiresAt: Date.now() + 1000 });
    await expect(readNativeCalendarSnapshot(scope, "month:2026-12")).resolves.toEqual({ data: { events: [] }, savedAt: 100 });
    await replaceNativeCalendarSnapshot(otherScope, "month:2027-01", { events: [] });
    expect(state.readSnapshot).toHaveBeenCalledWith({ ...scope, snapshotId: "month:2026-12" });
    expect(state.replaceSnapshot).toHaveBeenCalledWith(expect.objectContaining({
      ...otherScope,
      snapshotId: "month:2027-01",
      payload: '{"events":[]}',
    }));
  });

  it("fails closed for missing, expired and corrupt snapshots", async () => {
    await expect(readNativeCalendarSnapshot(scope, "missing")).resolves.toBeNull();
    state.readSnapshot.mockResolvedValueOnce({ payload: '{"events":[]}', savedAt: 1, expiresAt: Date.now() - 1 });
    await expect(readNativeCalendarSnapshot(scope, "expired")).resolves.toBeNull();
    state.readSnapshot.mockResolvedValueOnce({ payload: "not-json", savedAt: 1, expiresAt: Date.now() + 1000 });
    await expect(readNativeCalendarSnapshot(scope, "corrupt")).resolves.toBeNull();
    expect(state.deleteSnapshot).toHaveBeenCalledTimes(2);
  });

  it("refuses authentication and Timesheet data and supports scoped deletion", async () => {
    await expect(replaceNativeCalendarSnapshot(scope, "today", { access_token: "private" })).resolves.toBe(false);
    await expect(replaceNativeCalendarSnapshot(scope, "today", { events: [{ timesheet_entries: [] }] })).resolves.toBe(false);
    expect(state.replaceSnapshot).not.toHaveBeenCalled();
    await deleteNativeCalendarSnapshot(scope, "today");
    await deleteNativeCalendarScope(otherScope);
    expect(state.deleteSnapshot).toHaveBeenCalledWith({ ...scope, snapshotId: "today" });
    expect(state.deleteScope).toHaveBeenCalledWith(otherScope);
  });

  it("uses the existing cleanup for session, account-switch and household loss without broad web deletion", async () => {
    const client = new QueryClient();
    await clearProtectedSessionData(client);
    expect(state.clear).toHaveBeenCalledTimes(1);
    expect(state.deleteHousehold).not.toHaveBeenCalled();
    await clearProtectedHouseholdData(client, { kind: "household", userId: "user-a", familyId: "family-a" });
    expect(state.deleteHousehold).toHaveBeenCalledWith({ userId: "user-a", familyId: "family-a" });
    expect(state.clear).toHaveBeenCalledTimes(1);
    state.clear.mockClear();
    state.deleteHousehold.mockClear();
    state.native = false;
    await clearNativeCalendarCache();
    await clearNativeCalendarCache({ userId: "user-a", familyId: "family-a" });
    expect(state.clear).not.toHaveBeenCalled();
    expect(state.deleteHousehold).not.toHaveBeenCalled();
    client.clear();
  });
});
