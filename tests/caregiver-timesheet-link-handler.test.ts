import { beforeEach, describe, expect, it, vi } from "vitest";
import { payPeriodFor } from "../src/lib/timesheet-periods";

const mocks = vi.hoisted(() => ({ me: vi.fn(), ensure: vi.fn(), eq: vi.fn(), linked: null as Record<string, unknown> | null }));
vi.mock("@tanstack/react-start", () => ({ createServerFn: () => {
  const chain = { middleware: () => chain, inputValidator: () => chain, handler: (handler: unknown) => handler };
  return chain;
}, createMiddleware: () => {
  const chain = { middleware: () => chain, server: () => chain };
  return chain;
} }));
vi.mock("../src/integrations/supabase/auth-middleware", () => ({ requireSupabaseAuth: {} }));
vi.mock("../src/lib/timesheets.server", () => ({
  myCaregiver: mocks.me, ensureTimesheet: mocks.ensure, householdTimesheetsOn: async () => true,
  loadPaySettings: async () => ({ settings: { frequency: "weekly", anchor_date: "2026-01-05", semimonthly_first_end: 15 }, timeZone: "UTC" }),
  todayKey: () => "2026-11-29", timesheetStartDate: async () => null, loadEntries: async () => [],
  adminDb: async () => ({ from: () => {
    const q = { select: () => q, eq: (key: string, value: unknown) => { mocks.eq(key, value); return q; },
      maybeSingle: async () => ({ data: mocks.linked, error: null }), single: async () => ({ data: mocks.linked, error: null }) };
    return q;
  } }),
}));
import { getMyTimesheet } from "../src/lib/timesheets.functions";

// Tests exercise the real handler; only framework transport and data access are mocked.
const handler = getMyTimesheet as unknown as (input: { data: { family_id: string; period_start: string; offset: number }; context: { userId: string; supabase: object } }) => Promise<{ period_start: string; period_end: string }>;
const input = (period: string) => ({ data: { family_id: "selected-family", period_start: period, offset: 0 }, context: { userId: "verified-caregiver", supabase: {} } });
beforeEach(() => {
  vi.clearAllMocks(); mocks.linked = null;
  mocks.me.mockResolvedValue({ familyId: "selected-family", memberId: "own-member", name: "Caregiver" });
  mocks.ensure.mockImplementation(async (_db: unknown, _family: string, _member: string, offset: number) => {
    const period = payPeriodFor({ frequency: "weekly", anchor_date: "2026-01-05", semimonthly_first_end: 15 }, "2026-11-29", offset);
    mocks.linked = { id: "sheet", period_start: period.start, period_end: period.end, status: "draft" };
    return { sheet: mocks.linked, timeZone: "UTC", startDate: null };
  });
});
describe("authorized caregiver email period handler", () => {
  it("reads back the selected household's exact emailed period", async () => {
    expect(await handler(input("2026-11-02"))).toMatchObject({ period_start: "2026-11-02", period_end: "2026-11-08" });
    expect(mocks.me).toHaveBeenCalledWith(expect.anything(), "verified-caregiver", "read", "selected-family");
    expect(mocks.ensure).toHaveBeenCalledWith(expect.anything(), "selected-family", "own-member", -3);
    expect(mocks.eq).toHaveBeenCalledWith("family_id", "selected-family");
    expect(mocks.eq).toHaveBeenCalledWith("family_member_id", "own-member");
  });
  it("honors stored historical boundaries rather than rewriting the timesheet", async () => {
    mocks.linked = { id: "historical", status: "approved", period_start: "2026-11-03", period_end: "2026-11-16" };
    expect(await handler(input("2026-11-03"))).toMatchObject({ period_start: "2026-11-03", period_end: "2026-11-16" });
    expect(mocks.ensure).not.toHaveBeenCalled();
  });
  it("never labels a historical period current, even when its stored boundaries no longer match the schedule", async () => {
    mocks.linked = { id: "historical", status: "approved", period_start: "2026-11-03", period_end: "2026-11-16" };
    expect(await handler(input("2026-11-03"))).toMatchObject({ offset: 0, is_current: false });
    expect(await handler(input("2026-11-02"))).toMatchObject({ offset: -3, is_current: false });
  });
  it("labels only the period containing today current", async () => {
    expect(await handler(input("2026-11-23"))).toMatchObject({ period_start: "2026-11-23", period_end: "2026-11-29", offset: 0, is_current: true });
  });
  it("rejects an unavailable period without creating today's timesheet", async () => {
    await expect(handler(input("2026-11-03"))).rejects.toThrow("linked pay period");
    expect(mocks.ensure).not.toHaveBeenCalled();
  });
  it("rejects an unauthorized household before loading any timesheet", async () => {
    mocks.me.mockRejectedValue(new Error("Not authorised for this household"));
    await expect(handler(input("2026-11-02"))).rejects.toThrow("Not authorised");
    expect(mocks.eq).not.toHaveBeenCalled();
    expect(mocks.ensure).not.toHaveBeenCalled();
  });
});