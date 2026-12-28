import { beforeEach, expect, it, vi } from "vitest";
import { notifyOwnersOptOut, runTimesheetNotifications } from "@/lib/timesheet-notify.server";

const { push, config, email, admin, ensure } = vi.hoisted(() => ({
  push: vi.fn(), config: vi.fn(), email: vi.fn(), admin: vi.fn(), ensure: vi.fn(),
}));
vi.mock("@/lib/ios-push.server", () => ({
  iosPushConfig: config, pushTimesheetEvent: push, maintainIosPush: vi.fn(),
}));
vi.mock("@/lib/email-templates/send-email", () => ({ sendTemplateEmail: email }));
vi.mock("@/lib/timesheets.server", () => ({
  adminDb: admin, householdTimesheetsOn: () => true, ensureTimesheet: ensure, loadEntries: () => [{}],
  loadPaySettings: () => ({ settings: { frequency: "weekly", anchor_date: "2026-12-06", semimonthly_first_end: 15 }, timeZone: "America/Los_Angeles" }),
}));

// Weekly periods Sun–Sat in Los Angeles; the period Dec 13–19 ends Saturday Dec 19.
const BEFORE_SIX = new Date("2026-12-20T01:07:00Z"); // Dec 19, 5:07 PM
const ENDING = new Date("2026-12-20T02:07:00Z"); // Dec 19, 6:07 PM
const REMINDER = new Date("2026-12-21T02:07:00Z"); // Dec 20, 6:07 PM
const REVIEWED = "2026-12-19T12:00:00.000Z";
const sheet = { id: "sheet", family_id: "family", family_member_id: "member", status: "draft",
  period_start: "2026-12-13", period_end: "2026-12-19", reviewed_at: null as string | null };
type Pref = { event: string; email: boolean; push: boolean };

function fixture(opts: { status?: string; prefs?: Pref[]; emailsOn?: boolean; reviewedAt?: string } = {}) {
  const current = { ...sheet, status: opts.status ?? "draft", reviewed_at: opts.reviewedAt ?? null };
  ensure.mockImplementation(() => ({ sheet: current, timeZone: "America/Los_Angeles" }));
  const member = { id: "member", family_id: "family", active: true, timesheets_enabled: true, role: "caregiver", timesheet_emails_enabled: opts.emailsOn ?? true };
  const tables: Record<string, Record<string, unknown>[]> = {
    family_members: [member], timesheets: [current], timesheet_notifications: [],
    babysitter_access_profiles: [{ family_id: "family", family_user_id: "link" }],
    family_users: [{ id: "link", role: "viewer", family_id: "family", family_member_id: "member", user_id: "user", family_members: member }],
    timesheet_settings: [{ family_id: "family" }],
    timesheet_notification_preferences: (opts.prefs ?? []).map(p => ({ family_id: "family", user_id: "user", ...p })),
    families: [{ id: "family", name: "Fixture" }],
  };
  admin.mockReturnValue({
    auth: { admin: { getUserById: (id: string) => ({ data: { user: { email: `${id}@example.invalid` } } }) } },
    rpc(name: string, args: { _family: string; _user: string }) {
      if (name !== "read_timesheet_notification_prefs") throw new Error(name);
      return { data: tables.timesheet_notification_preferences!.filter(r =>
        r.family_id === args._family && r.user_id === args._user) };
    },
    from(table: string) {
      let data = tables[table]!;
      return {
        select() { return this; },
        eq(k: string, v: string) { data = data.filter(r => r[k] === v); return this; },
        lt(k: string, v: string) { data = data.filter(r => r[k] != null && String(r[k]) < v); return this; },
        gt(k: string, v: string) { data = data.filter(r => r[k] != null && String(r[k]) > v); return this; },
        not() { return this; }, limit() { return this; },
        maybeSingle: () => ({ data: data[0] }),
        then: (resolve: (result: unknown) => void) => resolve({ data }),
        insert() { return this; }, single: () => ({ data: { id: "claim" } }), update() { return this; },
      };
    },
  });
  return { member, tables };
}
const pushes = () => push.mock.calls.map(([event]) => `${event.kind}:${event.versionKey}`);
const emails = () => email.mock.calls.map(([template]) => template);

beforeEach(() => {
  vi.clearAllMocks();
  config.mockReturnValue({ qa: null });
  email.mockResolvedValue({ sent: true });
});

it("sends nothing before 6 PM on the final day", async () => {
  fixture();
  await runTimesheetNotifications(BEFORE_SIX);
  expect(pushes()).toEqual([]);
  expect(emails()).toEqual([]);
  expect(ensure).not.toHaveBeenCalled();
});

it("sends pay period ending for the current period from 6 PM household time", async () => {
  fixture();
  await runTimesheetNotifications(ENDING);
  expect(ensure.mock.calls.map(call => call[3])).toEqual([0]);
  expect(pushes()).toEqual(["ready:sheet"]);
  expect(emails()).toEqual(["timesheet-ready"]);
});

it("pushes the reminder 24 hours later with no earlier email on record and email off", async () => {
  fixture({ emailsOn: false });
  await runTimesheetNotifications(REMINDER);
  expect(pushes()).toEqual(["reminder:ready:sheet"]);
  expect(emails()).toEqual([]);
});

it.each(["submitted", "approved", "closed"])("sends no ending notice or reminder for a %s timesheet", async status => {
  fixture({ status });
  await runTimesheetNotifications(ENDING);
  await runTimesheetNotifications(REMINDER);
  expect(pushes()).toEqual([]);
  expect(emails()).toEqual([]);
});

it("follows the caregiver's own choice per event and channel", async () => {
  const prefs = [{ event: "ready", email: true, push: false }, { event: "reminder", email: false, push: true }];
  fixture({ prefs });
  await runTimesheetNotifications(ENDING);
  expect(pushes()).toEqual([]);
  expect(emails()).toEqual(["timesheet-ready"]);
  vi.clearAllMocks();
  email.mockResolvedValue({ sent: true });
  fixture({ prefs });
  await runTimesheetNotifications(REMINDER);
  expect(pushes()).toEqual(["reminder:ready:sheet"]);
  expect(emails()).toEqual([]);
});

it("does nothing at all when the caregiver chose neither channel", async () => {
  fixture({ prefs: [{ event: "ready", email: false, push: false }, { event: "reminder", email: false, push: false }] });
  await runTimesheetNotifications(ENDING);
  await runTimesheetNotifications(REMINDER);
  expect(ensure).not.toHaveBeenCalled();
  expect(pushes()).toEqual([]);
});

it("reminds about an open correction request 24 hours after it, for that exact request only", async () => {
  fixture({ status: "needs_correction", reviewedAt: REVIEWED });
  await runTimesheetNotifications(new Date("2026-12-20T11:00:00Z")); // 23 hours: too early
  expect(pushes()).toEqual([]);
  await runTimesheetNotifications(new Date("2026-12-20T13:00:00Z"));
  expect(pushes()).toEqual([`reminder:correction:sheet:${REVIEWED}`]);
  expect(emails()).toEqual(["timesheet-reminder"]);
  vi.clearAllMocks();
  await runTimesheetNotifications(new Date("2026-12-23T13:00:00Z")); // window closed
  expect(pushes()).toEqual([]);
});

it.each([null, { qa: { mode: "sandbox_qa" } }, { qa: { mode: "testflight_qa" } }])(
  "skips scheduled push for disabled and controlled modes %j but still emails", async gate => {
    config.mockReturnValue(gate);
    fixture();
    await runTimesheetNotifications(ENDING);
    expect(push).not.toHaveBeenCalled();
    expect(emails()).toEqual(["timesheet-ready"]);
  });

it("emails only owners with at least one effective email choice when a caregiver opts out", async () => {
  const { tables } = fixture();
  tables.timesheet_settings![0]!.notify_owner_submit = false;
  for (const user_id of ["off", "legacy", "submitted", "resubmitted"]) {
    tables.family_users!.push({ family_id: "family", role: "owner", user_id });
    if (user_id === "legacy") continue;
    for (const event of ["submitted", "resubmitted"]) {
      tables.timesheet_notification_preferences!.push({ family_id: "family", user_id, event, email: user_id === event, push: true });
    }
  }
  await notifyOwnersOptOut("family", "member", REVIEWED);
  expect(email.mock.calls.map(([template, to]) => [template, to])).toEqual([
    ["timesheet-emails-off", "submitted@example.invalid"],
    ["timesheet-emails-off", "resubmitted@example.invalid"],
  ]);
});

it.each(["disabled", "wrong role", "missing profile", "different household"])(
  "skips correction reminder email when caregiver eligibility changes (%s)", async reason => {
    const { member, tables } = fixture({ status: "needs_correction", reviewedAt: REVIEWED,
      prefs: [{ event: "reminder", email: true, push: false }] });
    if (reason === "disabled") member.timesheets_enabled = false;
    if (reason === "wrong role") member.role = "adult";
    if (reason === "missing profile") tables.babysitter_access_profiles = [];
    if (reason === "different household") member.family_id = "other";
    await runTimesheetNotifications(new Date("2026-12-20T13:00:00Z"));
    expect(email).not.toHaveBeenCalled();
  },
);
