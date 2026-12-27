import { beforeEach, expect, it, vi } from "vitest";
import { runTimesheetNotifications } from "@/lib/timesheet-notify.server";

const { push, config, email, admin } = vi.hoisted(() => ({
  push: vi.fn(), config: vi.fn(), email: vi.fn(), admin: vi.fn(),
}));
vi.mock("@/lib/ios-push.server", () => ({
  iosPushConfig: config, pushTimesheetEvent: push, maintainIosPush: vi.fn(),
}));
vi.mock("@/lib/email-templates/send-email", () => ({ sendTemplateEmail: email }));
vi.mock("@/lib/timesheets.server", () => ({
  adminDb: admin, householdTimesheetsOn: () => true,
  ensureTimesheet: () => ({ sheet, timeZone: "UTC" }), loadEntries: () => [{}],
}));

const now = new Date("2026-12-20T12:00:00Z");
const sheet = { id: "sheet", family_id: "family", family_member_id: "member", status: "draft",
  period_start: "2026-12-01", period_end: "2026-12-15", reviewed_at: "review" };
const source = { family_id: "family", timesheet_id: "sheet", family_member_id: "member",
  kind: "ready", version_key: "sheet", status: "sent", created_at: "2026-12-18T12:00:00.000Z" };

function fixture(history: typeof source[], optedIn = false, status = "draft", ready = false) {
  const member = { id: "member", active: true, timesheets_enabled: true, role: "caregiver", timesheet_emails_enabled: optedIn };
  const tables: Record<string, Record<string, unknown>[]> = {
    family_members: [member], timesheets: [{ ...sheet, status }], timesheet_notifications: history,
    family_users: [{ family_id: "family", family_member_id: "member", user_id: "user", family_members: member }],
    timesheet_settings: [{ family_id: "family", notify_ready: ready, notify_reminder: true }],
    families: [{ id: "family", name: "Fixture" }],
  };
  admin.mockReturnValue({
    auth: { admin: { getUserById: () => ({ data: { user: { email: "fixture@example.invalid" } } }) } },
    from(table: string) {
      let data = tables[table]!;
      return {
        select() { return this; },
        eq(k: string, v: string) { data = data.filter(r => r[k] === v); return this; },
        in(k: string, values: string[]) { data = data.filter(r => values.includes(String(r[k]))); return this; },
        lt(k: string, v: string) { data = data.filter(r => String(r[k]) < v); return this; },
        gt(k: string, v: string) { data = data.filter(r => String(r[k]) > v); return this; },
        not() { return this; }, limit() { return this; },
        maybeSingle: () => ({ data: data[0] }),
        then: (resolve: (result: unknown) => void) => resolve({ data }),
        insert() { return this; }, single: () => ({ data: { id: "claim" } }), update() { return this; },
      };
    },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  config.mockReturnValue({ qa: null });
  email.mockResolvedValue({ sent: true });
});

it("can push ready with email off, but no sent email means no reminder", async () => {
  fixture([], false, "draft", true);
  await runTimesheetNotifications(now);
  expect(push.mock.calls.map(([event]) => event.kind)).toEqual(["ready"]);
  expect(email).not.toHaveBeenCalled();
});

it("excludes suppressed, unconfirmed, too recent and expired email records", async () => {
  fixture([{ ...source, status: "suppressed" }, { ...source, status: "claimed" },
    { ...source, created_at: "2026-12-19T12:00:00.000Z" }, { ...source, created_at: "2026-12-06T12:00:00.000Z" }], true);
  await runTimesheetNotifications(now);
  expect(push).not.toHaveBeenCalled();
  expect(email).not.toHaveBeenCalled();
});

it.each([true, false])("uses the prior sent email for push with current email opt-in %s", async optedIn => {
  fixture([source], optedIn);
  await runTimesheetNotifications(now);
  expect(push).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "reminder", versionKey: "ready:sheet" }));
  expect(email).toHaveBeenCalledTimes(optedIn ? 1 : 0);
});

it("matches only the current correction version", async () => {
  const correction = { ...source, kind: "correction", version_key: "sheet:review" };
  fixture([correction, { ...correction, version_key: "sheet:old" }], false, "needs_correction");
  await runTimesheetNotifications(now);
  expect(push).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ kind: "reminder", versionKey: "correction:sheet:review" }));
});

it.each([null, { qa: { mode: "sandbox_qa" } }, { qa: { mode: "testflight_qa" } }])(
  "skips scheduled push for disabled and controlled modes %j", async gate => {
    config.mockReturnValue(gate);
    fixture([source], true, "draft", true);
    await runTimesheetNotifications(now);
    expect(push).not.toHaveBeenCalled();
    expect(email).toHaveBeenCalledTimes(2);
  });
