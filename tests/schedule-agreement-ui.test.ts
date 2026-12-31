import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { CaregiverScheduleReview, WorkHub } from "@/components/CaregiverScheduleReview";
import { ScheduleMonth } from "@/components/ScheduleMonthEditor";
import {
  emptyDraft,
  scheduleRows,
  ReviewDrafts,
  replacedReview,
} from "@/lib/schedule-review-mobile";
import type { CaregiverReview } from "@/lib/schedule-agreement";

const month = "2027-05",
  date = month + "-09";
const morning = { date, title: "School pickup", start: "08:30", end: "12:45" };
const afternoon = { ...morning, start: "13:15", end: "16:00" };
const revised = { ...morning, start: "09:15" };
const view: Pick<CaregiverReview, "confirmed" | "changes" | "status"> = {
  status: "awaiting_caregivers",
  confirmed: [morning, afternoon].map((s) => ({ ...s, endDate: date, allDay: false })),
  changes: [{ id: "early", before: morning, after: revised, editable: true }],
};
it("renders the revised range once and preserves a second shift and full minute values", () => {
  const draft = emptyDraft();
  draft.edits["late"] = { kind: "add", ...morning, start: "17:00", end: "19:00" };
  const rows = scheduleRows(view, draft);
  expect(rows.map((r) => [r.kind, r.slot.start])).toEqual([
    ["modified", "09:15"],
    ["confirmed", "13:15"],
    ["added", "17:00"],
  ]);
  const html = renderToStaticMarkup(
    createElement(ScheduleMonth, {
      month,
      rows,
      notes: [{ date, text: "Note", author: "Family" }],
      onDay: () => {},
    }),
  );
  expect(html).toContain("Modified School pickup 9:15 AM – 12:45 PM");
  expect(html).toContain("Confirmed School pickup 1:15 PM – 4:00 PM");
  expect(html).toContain("Added School pickup 5:00 PM – 7:00 PM Comment");
  expect(html).not.toContain("8:30 AM");
  expect(html.match(/bg-member-amber/g)).toHaveLength(2);
  expect(html).toContain(">+</span>");
  expect(html).not.toContain("truncate");
});
it("consumes only one identical original and never merges an unrelated destination", () => {
  const rows = scheduleRows(
    {
      ...view,
      confirmed: [...view.confirmed!, view.confirmed![0]!],
      changes: [{ id: "early", before: morning, after: afternoon, editable: true }],
    },
    emptyDraft(),
  );
  expect(rows.filter((r) => r.slot.start === morning.start)).toHaveLength(1);
  expect(rows.filter((r) => r.slot.start === afternoon.start)).toHaveLength(2);
});
it("keeps removals struck through and restores the offer when the local removal is undone", () => {
  const draft = emptyDraft();
  draft.edits["early"] = { kind: "remove", id: "early" };
  const rows = scheduleRows(view, draft);
  expect(rows).toHaveLength(2);
  expect(rows[0]).toMatchObject({ kind: "removed", offered: revised, slot: revised });
  const html = renderToStaticMarkup(
    createElement(ScheduleMonth, { month, rows, notes: [], onDay: () => {} }),
  );
  expect(html).toContain("Removed School pickup");
  expect(html).toContain("bg-member-coral text-member-coral-ink line-through");
  delete draft.edits["early"];
  expect(scheduleRows(view, draft)[0]).toMatchObject({ kind: "modified", slot: revised });
  expect(
    scheduleRows({ ...view, status: "published" }, draft).every(
      (r) => r.kind === "confirmed" && !r.editable,
    ),
  ).toBe(true);
});
it("separates Work badges and opens the requested panel directly", () => {
  const render = (initial: "home" | "timesheets" | "schedule") =>
    renderToStaticMarkup(
      createElement(WorkHub, {
        initial,
        schedule: "Review destination",
        timesheets: "Time card destination",
        guides: "Help & Guides",
        scheduleCount: 2,
        timesheetCount: 1,
      }),
    );
  const hub = render("home");
  expect(hub.indexOf("Timesheets")).toBeLessThan(hub.indexOf("Schedules"));
  expect(hub).toContain('aria-label="1 pending"');
  expect(hub).toContain('aria-label="2 pending"');
  expect(hub).toContain("Help &amp; Guides");
  expect(hub).not.toContain("destination");
  expect(render("timesheets")).toContain("Time card destination");
  expect(render("schedule")).toContain("Review destination");
  expect(render("schedule")).toContain("lg:max-w-none");
  expect(render("schedule")).not.toContain("Time card destination");
});

it("keeps unchanged submitted ranges green and edits each eligible shift by ID", () => {
  const both = {
    ...view,
    changes: [...view.changes, { id: "late", before: afternoon, after: afternoon, editable: true }],
  };
  const draft = emptyDraft();
  const rows = scheduleRows(both, draft);
  expect(rows).toMatchObject([
    { id: "early", editable: true },
    { id: "late", kind: "confirmed", editable: true },
  ]);
  const html = renderToStaticMarkup(
    createElement(ScheduleMonth, { month, rows, notes: [], onDay: () => {} }),
  );
  expect(html).toContain("Unchanged School pickup");
  expect(html).toContain("text-member-sage-ink");
  expect(html.match(/bg-member-amber/g)).toHaveLength(1);
  draft.edits["late"] = { kind: "change", id: "late", ...afternoon, start: "14:45" };
  draft.edits["early"] = { kind: "remove", id: "early" };
  expect(scheduleRows(both, draft)).toMatchObject([
    { id: "early", kind: "removed" },
    { id: "late", kind: "modified", slot: { start: "14:45" } },
  ]);
  delete draft.edits["early"];
  expect(scheduleRows(both, draft)[1]?.slot.start).toBe("14:45");
});

it("keeps the acknowledged version open without accepting unrelated stale links", () => {
  expect(replacedReview(1, 2)).toBe(true);
  expect(replacedReview(1, 1, 2)).toBe(false);
  expect(replacedReview(1, 2, 2)).toBe(false);
  expect(replacedReview(1, 3, 2)).toBe(true);
});

it("keeps the six-week calendar read-only after a response and waits for publication", () => {
  const render = (status: CaregiverReview["status"]) =>
    renderToStaticMarkup(
      createElement(CaregiverScheduleReview, {
        view: {
          ...view,
          role: "caregiver",
          status,
          version: 2,
          month,
          timeZone: "UTC",
          agreementId: "a",
          familyId: "f",
          accepted: true,
          comments: [
            { author: "owner", text: "Old", date: month + "-03", version: 1 },
            { author: "caregiver", text: "Day details", date, version: 2 },
          ],
        },
        drafts: new ReviewDrafts(),
        user: "me",
        refresh: () => {},
        onSend: async () => {},
      }),
    );
  const sent = render("awaiting_owner");
  expect(sent).toContain("Waiting for the Schedule Manager");
  expect(sent).toContain("Modified School pickup");
  expect(sent).not.toContain("Accept Schedule");
  expect(sent).toMatch(/hidden [^"]*lg:line-clamp-2[^<]*<strong>You<\/strong> · Day details/);
  expect(sent.match(/bg-member-amber-soft/g)).toHaveLength(1);
  expect(sent.match(/type="button" aria-label="\w+, May/g)).toHaveLength(31);
  expect(sent.match(/bg-surface-muted\/50/g)).toHaveLength(11);
  for (const state of ["agreed", "publishing", "publication_failed"] as const)
    expect(render(state)).not.toContain("Published to your calendar");
  expect(render("published")).toContain("Published to your calendar");
});
