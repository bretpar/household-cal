import { describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn(), getRemote: vi.fn(), deleteRemote: vi.fn(), recurrence: vi.fn() }));
vi.mock("@/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: mocks.from, rpc: mocks.rpc } }));
vi.mock("@/lib/google/crypto.server", () => ({ decryptConnectionKey: () => "test-only" }));
vi.mock("@/lib/google/delivery", () => ({ deliveryRemoteId: async () => "remote", remoteMatchesDelivery: () => true }));
vi.mock("@/lib/google/api.server", () => ({ getEventRaw: mocks.getRemote, deleteEvent: mocks.deleteRemote, insertEvent: vi.fn(), patchEvent: vi.fn() }));
vi.mock("@/lib/caregiver-recurrence.server", () => ({ ensureCaregiverOccurrences: mocks.recurrence }));

import { syncCaregiverWork } from "../src/lib/caregiver-google.server";

describe("caregiver deletion transport fencing", () => {
  it("rejects a superseded attempt at the remote deletion boundary without generating shifts or acknowledging obsolete delivery", async () => {
    const rows: Record<string, object> = {
      caregiver_google_connections: { status: "connected", calendar_id: "calendar", connection_key_ciphertext: "test-only" },
      caregiver_work_shifts: { id: "shift", client_id: "client", deleted_at: "deleted" },
      caregiver_clients: { name: "Family" },
      caregiver_workspaces: { timezone: "UTC" },
    };
    mocks.from.mockImplementation((table: string) => {
      const q: any = { select: () => q, eq: () => q, single: async () => ({ data: rows[table], error: null }), maybeSingle: async () => ({ data: rows[table], error: null }) };
      return q;
    });
    mocks.rpc.mockImplementation(async (name: string) => ({ data: name === "claim_caregiver_google_delivery" ? [{ shift_id: "shift", calendar_id: "calendar", lease_token: "lease", version: "version", desired_action: "delete" }] : true, error: null }));
    let active = true;
    const assertActive = async () => { if (!active) throw new Error("Account deletion attempt is not committed"); };
    mocks.getRemote.mockImplementation(async () => {
      active = false;
      return { extendedProperties: { private: { ofc_caregiver_user_id: "u", ofc_caregiver_shift_id: "shift" } } };
    });
    await expect(syncCaregiverWork("u", 1, assertActive)).rejects.toThrow("not committed");
    expect(mocks.deleteRemote).not.toHaveBeenCalled();
    expect(mocks.recurrence).not.toHaveBeenCalled();
    expect(mocks.rpc.mock.calls.some(([name]) => name === "finish_caregiver_google_delivery")).toBe(false);
  });
});