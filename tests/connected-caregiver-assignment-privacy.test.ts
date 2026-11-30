import { beforeEach, describe, expect, it, vi } from "vitest";
import { getConnectedCaregiverCalendar } from "../src/lib/my-families.functions";

const state = vi.hoisted(() => ({ editable: true, restricted: false }));
const privilegedRead = vi.hoisted(() => vi.fn(() => {
  // Server-only ownership lookup; returns no shifts so hints depend only on calendar/date access.
  const q = { select: () => q, eq: () => q, in: async () => ({ data: [], error: null }) };
  return q;
}));

vi.mock("@tanstack/react-start", () => ({ createServerFn: () => {
  const builder = { middleware: () => builder, inputValidator: () => builder, handler: (handler: unknown) => handler };
  return builder;
} }));
vi.mock("../src/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("../src/integrations/supabase/client.server", () => ({ supabaseAdmin: { from: privilegedRead } }));
vi.mock("../src/lib/timesheets.server", () => ({ myCaregiver: async () => { throw new Error("Not timesheet eligible"); } }));
vi.mock("../src/lib/caregiver-occurrences.server", () => ({ loadSecureCaregiverOccurrences: async () => [
  { id: "slice", calendar_source_id: "calendar", display_mode: "events", member_ids: [], caregiver_full_span: false },
] }));
vi.mock("../src/lib/calendar-ops", () => ({ loadFamilyBundle: async (
  _db: unknown, _user: string, occurrences: (family: string, sources: unknown[], range: unknown) => Promise<unknown>, range: unknown,
) => {
  if (state.restricted) await occurrences("family", [], range);
  return {
    family: { id: "family", name: "Family" }, members: [],
    sources: [{ id: "calendar", active: true, provider: "local", display_mode: "events", calendar_kind: "custom" }],
    events: ["visible-one", "visible-two"].map(id => ({ id, calendar_source_id: "calendar", display_mode: "events", member_ids: [] })),
  };
} }));

function callerDb() {
  return { from: (table: string) => {
    const data = table === "family_users"
      ? [{ id: "membership", family_id: "family", role: "viewer", family_member_id: "own-member" }]
      : [{ family_user_id: "membership", calendar_editable: state.editable, date_scope: state.restricted ? "shift_days_only" : "all_permitted",
        updated_at: "2026-11-30T00:00:00Z", babysitter_access_calendars: [{ calendar_source_id: "calendar" }] }];
    const q = { select: () => q, eq: () => q, in: () => q,
      then: (resolve: (value: unknown) => unknown) => Promise.resolve({ data, error: null }).then(resolve) };
    return q;
  } };
}

type Listing = { households: { events: { id: string; read_only: boolean }[] }[] };
// The mock exposes the real handler so the test exercises the listing's data projection.
const invoke = getConnectedCaregiverCalendar as unknown as (request: unknown) => Promise<Listing>;
const list = () => invoke({ data: { from: "2026-11-30T00:00:00Z", to: "2026-12-02T00:00:00Z" }, context: { userId: "caregiver", supabase: callerDb() } });

beforeEach(() => { state.editable = true; state.restricted = false; privilegedRead.mockClear(); });
describe("connected calendar assignment privacy", () => {
  it("never reads another caregiver's privileged assignment identities", async () => {
    const result = await list();
    expect(result.households.flatMap(h => h.events).map(e => e.id)).toEqual(["visible-one", "visible-two"]);
    expect(JSON.stringify(result)).not.toContain("assignee_member_id");
  });
  it("uses identical editing hints for equally authorized events without an assignment side channel", async () => {
    expect((await list()).households.flatMap(h => h.events).map(e => e.read_only)).toEqual([false, false]);
  });
  it("preserves Read Only household permissions", async () => {
    state.editable = false;
    expect((await list()).households.flatMap(h => h.events).map(e => e.read_only)).toEqual([true, true]);
  });
  it("preserves the full-span restriction on scheduled-day occurrence slices", async () => {
    state.restricted = true;
    expect((await list()).households.flatMap(h => h.events)).toEqual([expect.objectContaining({ id: "slice", read_only: true })]);
  });
});