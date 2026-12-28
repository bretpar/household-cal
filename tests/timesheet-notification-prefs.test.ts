import { describe, expect, it } from "vitest";

import {
  CAREGIVER_TIMESHEET_EVENTS, OWNER_TIMESHEET_EVENTS, scheduledTimesheetMoments, timesheetPrefChangeInput,
} from "@/lib/timesheet-notification-prefs";
import { resolveTimesheetPrefs, saveTimesheetPref, timesheetPushOptIn } from "@/lib/timesheet-notification-prefs.server";

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  return {
    tables,
    rpc(name: string, args: any) {
      const rows = tables["timesheet_notification_preferences"]!;
      const mine = () => rows.filter(r => r["family_id"] === args._family && r["user_id"] === args._user);
      if (name === "read_timesheet_notification_prefs") return { data: mine() };
      if (name !== "save_timesheet_notification_pref") throw new Error(name);
      for (const event of Object.keys(args._seed)) {
        if (!mine().some(r => r["event"] === event)) rows.push({
          family_id: args._family, user_id: args._user, event, ...args._seed[event],
        });
      }
      mine().find(r => r["event"] === args._event)![args._channel] = args._enabled;
      return { data: true };
    },
    from(name: string) {
      const rows = (tables[name] ??= []);
      const filters: ((r: Row) => boolean)[] = [];
      const match = () => rows.filter(r => filters.every(f => f(r)));
      const api = {
        select: () => api,
        eq(k: string, v: unknown) { filters.push(r => r[k] === v); return api; },
        maybeSingle: async () => ({ data: match()[0] ?? null, error: null }),
        limit: async () => ({ data: match(), error: null }),
      };
      return api;
    },
  };
}
const household = (settings: Row = {}, caregiverEmails = true) => fakeDb({
  timesheet_settings: [{ family_id: "fam", ...settings }],
  families: [{ id: "fam", timesheets_enabled: true }, { id: "other", timesheets_enabled: true }, { id: "off", timesheets_enabled: false }],
  family_users: [
    { id: "link-owner", family_id: "fam", user_id: "owner", role: "owner", family_member_id: null },
    { id: "link-sitter", family_id: "fam", user_id: "sitter", role: "viewer", family_member_id: "member" },
  ],
  babysitter_access_profiles: [{ family_user_id: "link-sitter", family_id: "fam" }],
  family_members: [{ id: "member", family_id: "fam", role: "caregiver", active: true, removed_at: null, timesheets_enabled: true, timesheet_emails_enabled: caregiverEmails }],
  timesheet_notification_preferences: [],
});
const weekly = { frequency: "weekly" as const, anchor_date: "2026-12-06", semimonthly_first_end: 15 };
const LA = "America/Los_Angeles";

describe("timing from the pay period, in household local time", () => {
  it("pay period ending is due from 6 PM on the final day, not before", () => {
    expect(scheduledTimesheetMoments(weekly, LA, new Date("2026-12-20T01:59:00Z"))).toEqual({ readyOffset: null, reminderDue: false });
    expect(scheduledTimesheetMoments(weekly, LA, new Date("2026-12-20T02:00:00Z"))).toEqual({ readyOffset: 0, reminderDue: false });
    // After local midnight the period has ended: still the same notice, addressed as the previous period.
    expect(scheduledTimesheetMoments(weekly, LA, new Date("2026-12-20T09:00:00Z"))).toEqual({ readyOffset: -1, reminderDue: false });
  });
  it("the reminder is due 24 hours later and stops after its window", () => {
    expect(scheduledTimesheetMoments(weekly, LA, new Date("2026-12-21T01:59:00Z")).reminderDue).toBe(false);
    expect(scheduledTimesheetMoments(weekly, LA, new Date("2026-12-21T02:00:00Z"))).toEqual({ readyOffset: null, reminderDue: true });
    expect(scheduledTimesheetMoments(weekly, LA, new Date("2026-12-22T20:00:00Z")).reminderDue).toBe(true);
    expect(scheduledTimesheetMoments(weekly, LA, new Date("2026-12-23T20:00:00Z")).reminderDue).toBe(false);
  });
});

describe("earlier email switches carry over for email only", () => {
  it("a household email switch that was off keeps that email off but leaves Push on by default", async () => {
    const db = household({ notify_ready: false, notify_owner_submit: false });
    const sitter = await resolveTimesheetPrefs(db, "fam", "sitter", CAREGIVER_TIMESHEET_EVENTS);
    expect(sitter.ready).toEqual({ email: false, push: true });
    expect(sitter.approved).toEqual({ email: true, push: true });
    const owner = await resolveTimesheetPrefs(db, "fam", "owner", OWNER_TIMESHEET_EVENTS);
    expect(owner).toEqual({ submitted: { email: false, push: true }, resubmitted: { email: false, push: true } });
    expect(await timesheetPushOptIn(db, "owner", "fam")).toBe(true);
  });
  it("a caregiver who turned timesheet emails off keeps every email off; owners are unaffected", async () => {
    const db = household({}, false);
    const sitter = await resolveTimesheetPrefs(db, "fam", "sitter", CAREGIVER_TIMESHEET_EVENTS);
    for (const event of CAREGIVER_TIMESHEET_EVENTS) expect(sitter[event]).toEqual({ email: false, push: true });
    expect((await resolveTimesheetPrefs(db, "fam", "owner", ["submitted"])).submitted).toEqual({ email: true, push: true });
  });
  it("a saved personal choice wins over the earlier household switch in both directions", async () => {
    const db = household({ notify_ready: false });
    db.tables["timesheet_notification_preferences"]!.push(
      { family_id: "fam", user_id: "sitter", event: "ready", email: true, push: false },
      { family_id: "fam", user_id: "sitter", event: "approved", email: false, push: false },
    );
    const sitter = await resolveTimesheetPrefs(db, "fam", "sitter", ["ready", "approved", "reminder"]);
    expect(sitter).toEqual({ ready: { email: true, push: false }, approved: { email: false, push: false }, reminder: { email: true, push: true } });
  });
});

describe("saving one choice", () => {
  it("changes only that event and channel and never switches the others on", async () => {
    const db = household({ notify_ready: false }, false);
    const { after } = await saveTimesheetPref(db, { familyId: "fam", userId: "sitter", role: "caregiver", event: "approved", channel: "email", enabled: true });
    expect(after).toEqual({
      ready: { email: false, push: true }, reminder: { email: false, push: true },
      correction: { email: false, push: true }, approved: { email: true, push: true },
    });
    expect(db.tables["timesheet_notification_preferences"]).toHaveLength(4);
  });
  it("an owner's choice is stored for the owner only and leaves the caregiver's choices alone", async () => {
    const db = household();
    await saveTimesheetPref(db, { familyId: "fam", userId: "owner", role: "owner", event: "resubmitted", channel: "push", enabled: false });
    const rows = db.tables["timesheet_notification_preferences"]!;
    expect(rows.map(r => `${r["user_id"]}:${r["event"]}`).sort()).toEqual(["owner:resubmitted", "owner:submitted"]);
    expect((await resolveTimesheetPrefs(db, "fam", "owner", OWNER_TIMESHEET_EVENTS))).toEqual({ submitted: { email: true, push: true }, resubmitted: { email: true, push: false } });
    expect((await resolveTimesheetPrefs(db, "fam", "sitter", ["approved"])).approved).toEqual({ email: true, push: true });
  });
  it("rejects another role's event and any attempt to name a user", () => {
    const ok = { role: "owner", event: "submitted", channel: "email", enabled: false };
    expect(timesheetPrefChangeInput.safeParse(ok).success).toBe(true);
    expect(timesheetPrefChangeInput.safeParse({ ...ok, event: "approved" }).success).toBe(false);
    expect(timesheetPrefChangeInput.safeParse({ ...ok, role: "caregiver" }).success).toBe(false);
    expect(timesheetPrefChangeInput.safeParse({ ...ok, user_id: "sitter" }).success).toBe(false);
  });
});

describe("Push choices decide whether a signed-in iPhone may register", () => {
  it("is on by default for someone who never configured anything", async () => {
    const db = household();
    expect(await timesheetPushOptIn(db, "sitter", "fam")).toBe(true);
    expect(await timesheetPushOptIn(db, "owner", null)).toBe(true);
    const sitter = await resolveTimesheetPrefs(db, "fam", "sitter", CAREGIVER_TIMESHEET_EVENTS);
    for (const event of CAREGIVER_TIMESHEET_EVENTS) expect(sitter[event]).toEqual({ email: true, push: true });
  });
  it("keeps an explicit opt-out: every Push saved off means no device", async () => {
    const db = household();
    for (const event of CAREGIVER_TIMESHEET_EVENTS) await saveTimesheetPref(db, { familyId: "fam", userId: "sitter", role: "caregiver", event, channel: "push", enabled: false });
    expect(await timesheetPushOptIn(db, "sitter", "fam")).toBe(false);
    expect(await timesheetPushOptIn(db, "owner", "fam")).toBe(true); // the owner's own choices are untouched
  });
  it("has no answer for someone outside the household", async () => {
    expect(await timesheetPushOptIn(household(), "stranger", "fam")).toBeNull();
  });
  it("ignores households where the person cannot receive timesheet alerts, so they never cause a prompt", async () => {
    const db = household();
    // Timesheets off for the household; a plain Viewer; a caregiver whose Timesheets were switched off.
    db.tables["family_users"]!.push(
      { id: "l1", family_id: "off", user_id: "roamer", role: "owner", family_member_id: null },
      { id: "l2", family_id: "fam", user_id: "roamer", role: "viewer", family_member_id: null },
      { id: "l3", family_id: "other", user_id: "roamer", role: "viewer", family_member_id: "m3" },
    );
    db.tables["babysitter_access_profiles"]!.push({ family_user_id: "l3", family_id: "other" });
    db.tables["family_members"]!.push({ id: "m3", family_id: "other", role: "caregiver", active: true, removed_at: null, timesheets_enabled: false });
    expect(await timesheetPushOptIn(db, "roamer", null)).toBeNull();
    for (const family of ["off", "fam", "other"]) expect(await timesheetPushOptIn(db, "roamer", family)).toBeNull();
    // Becoming an eligible caregiver in one household is enough for an answer.
    db.tables["family_members"]!.find(m => m["id"] === "m3")!["timesheets_enabled"] = true;
    expect(await timesheetPushOptIn(db, "roamer", null)).toBe(true);
  });
  it("gives no answer when eligibility cannot be read", async () => {
    const db = household();
    const from = db.from.bind(db);
    db.from = (name: string) => name === "families"
      ? { select() { return this; }, eq() { return this; }, maybeSingle: async () => ({ data: null, error: { message: "down" } }) } as never
      : from(name);
    await expect(timesheetPushOptIn(db, "owner", "fam")).rejects.toThrow();
  });
});
