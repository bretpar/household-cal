import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../src/integrations/supabase/types";
import { mutateCaregiverEvent, type CaregiverEventMutation } from "../src/lib/caregiver-events.server";

const state = vi.hoisted(() => ({ scope: "all_permitted", version: "original", captured: "", narrowAt: "", written: false, sequence: [] as string[] }));
const rpc = vi.hoisted(() => vi.fn(async (name: string, args: Record<string, unknown>) => {
  state.sequence.push(name);
  if (name === "caregiver_calendar_snapshot") {
    if (state.narrowAt === "before-snapshot") { state.scope = "shift_days_only"; state.version = "narrowed"; }
    state.captured = state.version;
    return { data: state.captured, error: null };
  }
  if (state.narrowAt === "before-mutation") { state.scope = "shift_days_only"; state.version = "narrowed"; }
  const bound = JSON.parse(String(args["_snapshot"])) as { state: string; date_scope: string };
  if (bound.state !== state.version || bound.date_scope !== state.scope) return { data: null, error: { code: "P0001", message: "Calendar or access changed" } };
  state.written = true;
  return { data: "event-new", error: null };
}));
vi.mock("../src/integrations/supabase/client.server", () => ({ supabaseAdmin: { rpc, from: (table: string) => {
  const data = table === "events" ? { id: "event-original", calendar_source_id: "calendar", recurrence_rule: null }
    : { assignment: "caregiver", assignee_member_id: "another-caregiver" };
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data, error: null }) };
  return q;
} } }));
vi.mock("../src/lib/calendar.functions", () => ({ shiftMembersOrNull: async () => [], openReconcile: async () => "hold", releaseReconcile: async () => {}, finishReconcile: async () => {} }));
vi.mock("../src/lib/google/push.server", () => ({ pushWithDeadline: async () => "pending" }));
vi.mock("../src/lib/caregiver-occurrences.server", () => ({ loadSecureCaregiverOccurrences: async () => [] }));

function db() {
  return { from: (table: string) => {
    state.sequence.push(table);
    if (table === "family_users" && state.captured && state.narrowAt === "before-access") { state.scope = "shift_days_only"; state.version = "narrowed"; }
    const data = table === "family_users" ? { id: "membership", role: "viewer", family_member_id: "member" }
      : table === "babysitter_access_profiles" ? { calendar_editable: true, date_scope: state.scope }
      : table === "families" ? { timezone: "UTC", babysitter_calendar_source_id: null }
      : [{ id: "calendar", provider: "local", active: true, display_mode: "events", calendar_kind: "household_default" }];
    const result = { data, error: null };
    const q = { select: () => q, eq: () => q, maybeSingle: async () => result, single: async () => result,
      then: (resolve: (v: unknown) => unknown) => Promise.resolve(result).then(resolve) };
    return q;
  } } as unknown as SupabaseClient<Database>;
}
const request: CaregiverEventMutation = { family_id: "family", event_id: null, occurrence_day: "2026-11-29", scope: "series", delete: false,
  input: { calendar_source_id: "calendar", title: "New event", start_at: "2026-11-29T10:00:00Z", end_at: "2026-11-29T11:00:00Z", all_day: false,
    location: null, notes: null, event_type: "other", recurrence_rule: null, member_ids: [] } };
beforeEach(() => { Object.assign(state, { scope: "all_permitted", version: "original", captured: "", narrowAt: "", written: false, sequence: [] }); rpc.mockClear(); });
describe("snapshot-consistent caregiver date authorization", () => {
  it("captures the snapshot before reading caregiver scope and binds that scope to the mutation", async () => {
    await mutateCaregiverEvent(db(), "caregiver", request);
    expect(state.sequence.indexOf("caregiver_calendar_snapshot")).toBeLessThan(state.sequence.lastIndexOf("family_users"));
    expect(rpc).toHaveBeenCalledWith("mutate_caregiver_calendar_event", expect.objectContaining({ _snapshot: JSON.stringify({ state: "original", date_scope: "all_permitted" }) }));
    expect(state.written).toBe(true);
  });
  it("fails closed when access narrows before snapshot acquisition", async () => {
    state.narrowAt = "before-snapshot";
    await expect(mutateCaregiverEvent(db(), "caregiver", request)).rejects.toThrow();
    expect(state.written).toBe(false);
  });
  it("fails closed when access narrows between the snapshot and authorization reads", async () => {
    state.narrowAt = "before-access";
    await expect(mutateCaregiverEvent(db(), "caregiver", request)).rejects.toThrow();
    expect(state.written).toBe(false);
  });
  it("rejects a concurrent narrowing after date validation at the atomic boundary", async () => {
    state.narrowAt = "before-mutation";
    await expect(mutateCaregiverEvent(db(), "caregiver", request)).rejects.toThrow("Calendar or access changed");
    expect(state.written).toBe(false);
  });
  it("rejects another caregiver's shift even when the listing offers an editing hint", async () => {
    await expect(mutateCaregiverEvent(db(), "caregiver", { ...request, event_id: "event-original" }))
      .rejects.toThrow("Another caregiver's shift cannot be changed");
    expect(state.written).toBe(false);
    expect(rpc).not.toHaveBeenCalledWith("mutate_caregiver_calendar_event", expect.anything());
  });
});