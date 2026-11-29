import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/integrations/supabase/types";
import { caregiverEventAccess } from "../src/lib/caregiver-events.server";

function accessDb(editable: boolean, family = "family-a", role = "viewer") {
  const eq = vi.fn();
  const db = { from: (table: string) => {
    const q = { select: () => q, eq: (key: string, value: unknown) => { eq(key, value); return q; }, maybeSingle: async () => ({ error: null,
      data: table === "family_users" ? { id: "membership-a", family_member_id: "member-a", role } : { calendar_editable: editable, date_scope: "shift_days_only" } }) };
    return q;
  } } as unknown as SupabaseClient<Database>;
  return { db, eq, family };
}
describe("fresh household caregiver event permission", () => {
  it("defaults Read Only caregivers to a server-side denial", async () => {
    const { db } = accessDb(false);
    await expect(caregiverEventAccess(db, "user-a", "family-a")).rejects.toThrow("Read Only");
  });
  it("scopes Editable access to the selected family and authenticated user", async () => {
    const { db, eq } = accessDb(true);
    await expect(caregiverEventAccess(db, "user-a", "family-a")).resolves.toMatchObject({ restricted: true });
    expect(eq).toHaveBeenCalledWith("user_id", "user-a");
    expect(eq).toHaveBeenCalledWith("family_id", "family-a");
    expect(eq).toHaveBeenCalledWith("family_user_id", "membership-a");
  });
  it("rechecks revoked permission on the next request instead of caching consent", async () => {
    await expect(caregiverEventAccess(accessDb(true).db, "user-a", "family-a")).resolves.toMatchObject({ restricted: true });
    await expect(caregiverEventAccess(accessDb(false).db, "user-a", "family-a")).rejects.toThrow("Read Only");
  });
  it("does not grant caregiver capability from Owner or ordinary Editor roles", async () => {
    await expect(caregiverEventAccess(accessDb(true, "family-a", "editor").db, "user-a", "family-a")).rejects.toThrow("Caregiver access required");
  });
});