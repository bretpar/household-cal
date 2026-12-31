import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { it, expect, vi } from "vitest";
import { MemberBadgeRow, visibleBadges } from "@/components/MemberBadge";
import { ScheduleHistory } from "@/components/ScheduleHistory";
import { calendarHistory } from "@/lib/schedule-agreement.server";
import type { Db } from "@/lib/calendar-ops";
vi.mock("@/lib/calendar-store", () => ({
  useCalendar: () => ({
    hiddenBadgeIds: new Set(["self", "other"]),
    reviewHouseholds: ["home"],
    members: [],
    memberById: { self: { family_id: "home" }, other: { family_id: "disabled", initial: "O" } },
    styleFor: () => ({ badge: "" }),
  }),
}));
vi.mock("@/lib/schedule-agreement.functions", () => ({ getCalendarHistory: vi.fn() }));
vi.mock("@/lib/schedule-agreement-gate", () => ({ scheduleAgreementsEnabled: true }));
vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (table: string) => ({
      select: () =>
        table === "babysitter_shifts"
          ? {
              eq: () => ({
                in: () => ({
                  data: [
                    { event_id: "self", assignment: "caregiver", assignee_member_id: "self" },
                    { event_id: "legacy", assignment: "caregiver", family_user_id: "link" },
                    { event_id: "peer", assignment: "caregiver", assignee_member_id: "peer" },
                  ],
                }),
              }),
            }
          : { in: () => ({ data: [{ family_id: "home" }] }) },
    }),
  },
}));
vi.mock("@/lib/caregiver-occurrences.server", () => ({ loadSecureCaregiverOccurrences: vi.fn() }));
vi.mock("@/lib/calendar-ops", () => ({
  loadFamilyBundle: async () => ({
    family: { id: "home", babysitter_calendar_source_id: "mixed" },
    events: ["self", "peer", "ordinary", "legacy"].map((id) => ({
      id,
      title: id,
      calendar_source_id: "mixed",
      shift_assignment: id === "ordinary" ? null : { kind: "caregiver", family_member_id: id },
      start_at: "2020-01-05T09:00:00Z",
      end_at: "2020-01-05T15:00:00Z",
      all_day: false,
      member_ids: [],
      participants: [],
      excluded_dates: [],
    })),
  }),
}));
it("hides only the caregiver's own badge, deduplicates owner badges and preserves the event", () => {
  const ids = ["self", "peer", "self"];
  expect(visibleBadges(ids)).toEqual(["self", "peer"]);
  expect(visibleBadges(ids, new Set(["self"]))).toEqual(["peer"]);
  expect(renderToStaticMarkup(createElement(MemberBadgeRow, { ids: ["self"] }))).toBe("");
  expect(renderToStaticMarkup(createElement(MemberBadgeRow, { ids: ["other"] }))).toContain(
    ">O</span>",
  );
  expect(ids).toEqual(["self", "peer", "self"]);
});
it("prioritizes an actionable month and places history after the approval button", () => {
  const item = {
    familyId: "home",
    month: "2020-01",
    version: 1,
    seq: 1,
    agreementId: "past",
    needsResponse: false,
    status: "published" as const,
  };
  const html = renderToStaticMarkup(
    createElement(ScheduleHistory, {
      items: [
        item,
        {
          ...item,
          month: "2020-02",
          agreementId: "next",
          needsResponse: true,
          status: "awaiting_caregivers",
        },
      ],
      user: "me",
      familyId: "home",
      caregiver: true,
      render: (entry) => entry.agreementId + " Accept Schedule",
    }),
  );
  expect(html).toContain("next Accept Schedule");
  expect(html.indexOf("Schedule History")).toBeGreaterThan(html.indexOf("Accept Schedule"));
  expect(html).toContain("January 2020");
});
it("limits earlier calendar history by household, membership, date and caregiver assignment", async () => {
  function read(role: string, caregiver: boolean, familyId = "home", month = "2020-01") {
    const db = {
      from: (table: string) => {
        const q = {
          select: () => q,
          eq: () => q,
          single: () => ({
            data:
              table === "families"
                ? { timezone: "UTC" }
                : { id: "link", role, family_member_id: "self" },
          }),
        };
        return q;
      },
      rpc: () => ({ data: "self" }),
    } as unknown as Db;
    return calendarHistory(db, "me", { familyId, caregiver, month });
  }
  const mine = await read("viewer", true);
  expect(mine.map((s) => s.title).sort()).toEqual(["legacy", "self"]);
  expect(mine[0]).not.toHaveProperty("accepted");
  expect((await read("editor", false)).map((s) => s.title).sort()).toEqual([
    "legacy",
    "peer",
    "self",
  ]);
  await expect(read("viewer", false)).rejects.toThrow();
  await expect(read("viewer", true, "other")).rejects.toThrow();
  await expect(read("viewer", true, "home", "2099-01")).rejects.toThrow();
});
