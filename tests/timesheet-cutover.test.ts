import { expect, it, vi } from "vitest";
import {
  resolveTimesheetPrefs,
  saveTimesheetPref,
} from "@/lib/timesheet-notification-prefs.server";

const absent = { error: { code: "PGRST202" } };
const scope = {
  familyId: "family",
  userId: "owner",
  role: "owner",
  event: "submitted",
  channel: "email",
  enabled: false,
} as const;
const rows = () =>
  ["submitted", "resubmitted"].map((event) => ({ event, email: true, push: false }));
it("reads and saves one scoped channel on 0109 while the RPCs are absent", async () => {
  const data = rows();
  const filters: unknown[] = [];
  const table = {
    data,
    select() {
      return this;
    },
    eq(k: string, v: string) {
      filters.push([k, v]);
      return this;
    },
    upsert: vi.fn(() => ({})),
    update(p: object) {
      Object.assign(data[0]!, p);
      return this;
    },
    single() {
      return { data: data[0] };
    },
  };
  const db = {
    rpc: async () => absent,
    from: (name: string) => {
      expect(name).toBe("timesheet_notification_preferences");
      return table;
    },
  };
  const result = await saveTimesheetPref(db, scope);
  expect(result.after).toEqual({
    submitted: { email: false, push: false },
    resubmitted: { email: true, push: false },
  });
  expect(filters.slice(2, 5)).toEqual([
    ["family_id", "family"],
    ["user_id", "owner"],
    ["event", "submitted"],
  ]);
});
it("refuses to fall back on permission errors", async () => {
  const db = { rpc: async () => ({ error: { code: "42501" } }), from: vi.fn() };
  await expect(resolveTimesheetPrefs(db, "family", "owner", ["submitted"])).rejects.toThrow("load");
  expect(db.from).not.toHaveBeenCalled();
});
it("switches to RPCs when the table moves during a request", async () => {
  const rpc = vi.fn().mockResolvedValueOnce(absent).mockResolvedValue({ data: rows() });
  const table = {
    select() {
      return this;
    },
    eq() {
      return this;
    },
    error: { code: "42P01" },
  };
  expect(
    (await resolveTimesheetPrefs({ rpc, from: () => table }, "family", "owner", ["submitted"]))
      .submitted.email,
  ).toBe(true);
  expect(rpc).toHaveBeenCalledTimes(2);
});
