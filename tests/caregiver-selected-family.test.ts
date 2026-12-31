import { describe, expect, it, vi } from "vitest";
import { myCaregiver, type AnyDb } from "../src/lib/timesheets.server";

const adminRead = vi.hoisted(() => vi.fn());
vi.mock("../src/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: adminRead } }));

function query(result: unknown) {
  const eq = vi.fn(() => chain);
  const chain = { select: () => chain, eq, maybeSingle: async () => ({ data: result, error: null }) };
  return chain;
}
describe("selected household caregiver timesheet authorization", () => {
  it("uses the selected family and authenticated caregiver rather than current-household selection", async () => {
    const membership = query({ id: "my-membership" });
    const member = query({ name: "Caregiver", timesheets_enabled: true });
    adminRead.mockReturnValue(member);
    const rpc = vi.fn(async () => ({ data: "my-member", error: null }));
    const db: AnyDb = { from: () => membership, rpc };
    await expect(myCaregiver(db, "verified-user", "read", "selected-family")).resolves.toEqual({ familyId: "selected-family", memberId: "my-member", name: "Caregiver", leave: { sick: false, pto: false } });
    expect(membership.eq).toHaveBeenCalledWith("user_id", "verified-user");
    expect(membership.eq).toHaveBeenCalledWith("family_id", "selected-family");
    expect(rpc).toHaveBeenCalledWith("my_caregiver_member_id", { _family_id: "selected-family" });
    expect(member.eq).toHaveBeenCalledWith("family_id", "selected-family");
  });
  it("rejects another household before any privileged timesheet read", async () => {
    adminRead.mockClear();
    const db: AnyDb = { from: () => query(null), rpc: vi.fn() };
    await expect(myCaregiver(db, "verified-user", "read", "other-family")).rejects.toThrow("Not authorised for this household");
    expect(adminRead).not.toHaveBeenCalled();
    expect(db.rpc).not.toHaveBeenCalled();
  });
  it("retains the existing caregiver authorization helper for selected-family writes", async () => {
    adminRead.mockClear();
    const db: AnyDb = { from: () => query({ id: "ordinary-viewer" }), rpc: vi.fn(async () => ({ data: null, error: null })) };
    await expect(myCaregiver(db, "verified-user", "write", "selected-family")).rejects.toThrow("Timesheets are only available to caregivers");
    expect(adminRead).not.toHaveBeenCalled();
  });
});