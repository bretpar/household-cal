import { describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/integrations/supabase/types";
import { caregiverAccess, ensureInvitedCaregiverWorkspace } from "../src/lib/unified-caregiver.server";
import { authorizedCalendarSlices } from "../src/lib/caregiver-calendar-visibility";
import type { CalendarEvent } from "../src/lib/family-data";
import { connectedFamilyColor, saveConnectedFamilyColor } from "../src/lib/caregiver-family-colors";

const account = "caregiver-user";
function accessDb(role = "viewer", profile = true, existing = false) {
  const writes = vi.fn(() => Promise.resolve({ error: null }));
  const filters: unknown[][] = [];
  const db = { from: (table: string) => {
    const data = table === "family_users" ? [{ id: "membership", family_id: "family-a", role, families: { timezone: "America/Los_Angeles" } }]
      : table === "babysitter_access_profiles" ? profile ? [{ family_user_id: "membership" }] : []
      : existing ? { user_id: account, timezone: "UTC" } : null;
    const q = { select: () => q, eq: (...args: unknown[]) => { filters.push(args); return q; }, in: () => q,
      maybeSingle: () => Promise.resolve({ data, error: null }), upsert: writes,
      then: (resolve: (result: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve) };
    return q;
  } } as unknown as SupabaseClient<Database>;
  return { db, writes, filters };
}

describe("unified caregiver family access", () => {
  it("automatically opens invited-only caregivers without a contact or onboarding", async () => {
    const { db, writes, filters } = accessDb();
    await expect(ensureInvitedCaregiverWorkspace(db, account)).resolves.toEqual({ user_id: account, timezone: "America/Los_Angeles" });
    expect(writes).toHaveBeenCalledWith(expect.objectContaining({ user_id: account, onboarding_finished_at: expect.any(String) }), { onConflict: "user_id", ignoreDuplicates: true });
    expect(filters).toContainEqual(["user_id", account]);
  });
  it("never replaces an existing account's workspace or history", async () => {
    const { db, writes } = accessDb("viewer", true, true);
    await expect(ensureInvitedCaregiverWorkspace(db, account)).resolves.toEqual({ user_id: account, timezone: "UTC" });
    expect(writes).not.toHaveBeenCalled();
  });
  it("keeps ordinary Viewer and parent experiences out of the caregiver redirect", async () => {
    expect((await caregiverAccess(accessDb("viewer", false).db, account, "family-a")).eligible).toBe(false);
    expect((await caregiverAccess(accessDb("owner", true).db, account, "family-a")).eligible).toBe(false);
  });
  it("does not authorize a different selected household", async () => {
    expect((await caregiverAccess(accessDb().db, account, "family-b")).eligible).toBe(false);
  });
});

const event: CalendarEvent = { id: "event-a", family_id: "family-a", calendar_source_id: "calendar-a", title: "School", start_at: "2026-11-02T07:00:00Z", end_at: "2026-11-04T08:00:00Z", all_day: false, location: null, notes: null, event_type: "school", recurrence_rule: null, recurrence_until: null, excluded_dates: [], category_id: null, external_event_id: null, external_recurring_event_id: null, participants: [], member_ids: [], display_mode: "events", read_only: true, shift_gate: true };
describe("server-side shift-day visibility", () => {
  it("restores related events only on authorized household-local dates", () => {
    const rows = authorizedCalendarSlices([event], new Set(["2026-11-02"]), "America/Los_Angeles");
    expect(rows).toHaveLength(1);
    expect(rows[0]?.start_at).toBe("2026-11-02T08:00:00.000Z");
    expect(rows[0]?.end_at).toBe("2026-11-03T08:00:00.000Z");
    expect(rows[0]?.shift_gate).toBe(false);
    expect(rows[0]?.read_only).toBe(true);
  });
  it("returns no events when no shift dates are authorized", () => {
    expect(authorizedCalendarSlices([event], new Set(), "UTC")).toEqual([]);
  });
  it("does not expose an all-day event on its exclusive end date", () => {
    expect(authorizedCalendarSlices([{ ...event, all_day: true, start_at: "2026-11-01T00:00:00Z", end_at: "2026-11-02T00:00:00Z" }], new Set(["2026-11-02"]), "UTC")).toEqual([]);
  });
  it("never returns a raw recurring master", () => {
    expect(authorizedCalendarSlices([{ ...event, recurrence_rule: "FREQ=DAILY" }], new Set(["2026-11-02"]), "UTC")).toEqual([]);
  });
  it("uses the 25-hour DST fold day without spilling into another date", () => {
    const rows = authorizedCalendarSlices([{ ...event, start_at: "2026-11-01T07:00:00Z", end_at: "2026-11-03T08:00:00Z" }], new Set(["2026-11-01"]), "America/Los_Angeles");
    expect(rows[0]?.start_at).toBe("2026-11-01T07:00:00.000Z");
    expect(rows[0]?.end_at).toBe("2026-11-02T08:00:00.000Z");
  });
});

it("keeps personal household colors isolated across accounts and families", () => {
  const stored = new Map<string, string>();
  vi.stubGlobal("window", { localStorage: { getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value) } });
  try {
    saveConnectedFamilyColor("user-a", "family-a", "rose");
    expect(connectedFamilyColor("user-a", "family-a", 0)).toBe("rose");
    expect(connectedFamilyColor("user-b", "family-a", 0)).toBe("sky");
    expect(connectedFamilyColor("user-a", "family-b", 0)).toBe("sky");
  } finally { vi.unstubAllGlobals(); }
});