import { describe, expect, it } from "vitest";

import {
  CAREGIVER_TIMESHEET_EVENTS, OWNER_TIMESHEET_EVENTS, scheduledTimesheetMoments, timesheetPrefChangeInput,
} from "@/lib/timesheet-notification-prefs";
import { resolveTimesheetPrefs, saveTimesheetPref } from "@/lib/timesheet-notification-prefs.server";

type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  return {
    tables,
    from(name: string) {
      const rows = (tables[name] ??= []);
      const filters: ((r: Row) => boolean)[] = [];
      let patch: Row | null = null;
      const match = () => rows.filter(r => filters.every(f => f(r)));
      const api = {
        select: () => api,
        eq(k: string, v: unknown) { filters.push(r => r[k] === v); return api; },
        maybeSingle: async () => ({ data: match()[0] ?? null, error: null }),
        upsert(next: Row[]) {
          for (const r of next) if (!rows.some(x => x["family_id"] === r["family_id"] && x["user_id"] === r["user_id"] && x["event"] === r["event"])) rows.push({ ...r });
          return Promise.resolve({ error: null });
        },
        update(p: Row) { patch = p; return api; },
        then(resolve: (v: unknown) => void) {
          const found = match();
          if (patch) for (const r of found) Object.assign(r, patch);
          resolve({ data: found, error: null });
        },
      };
      return api;
    },
  };
}
const household = (settings: Row = {}, caregiverEmails = true) => fakeDb({
  timesheet_settings: [{ family_id: "fam", ...settings }],
  family_users: [{ family_id: "fam", user_id: "owner", family_member_id: null }, { family_id: "fam", user_id: "sitter", family_member_id: "member" }],
  family_members: [{ id: "member", timesheet_emails_enabled: caregiverEmails }],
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

describe("existing switches carry over without enabling anything", () => {
  it("a household switch that was off stays off for email and push until the person chooses", async () => {
    const db = household({ notify_ready: false, notify_owner_submit: false });
    const sitter = await resolveTimesheetPrefs(db, "fam", "sitter", CAREGIVER_TIMESHEET_EVENTS);
    expect(sitter.ready).toEqual({ email: false, push: false });
    expect(sitter.approved).toEqual({ email: true, push: true });
    const owner = await resolveTimesheetPrefs(db, "fam", "owner", OWNER_TIMESHEET_EVENTS);
    expect(owner).toEqual({ submitted: { email: false, push: false }, resubmitted: { email: false, push: false } });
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
      ready: { email: false, push: false }, reminder: { email: false, push: true },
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
