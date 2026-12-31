import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OwnerScheduleReview } from "@/components/OwnerScheduleReview";
import { ReviewDrafts } from "@/lib/schedule-review-mobile";
import { expect, it, vi } from "vitest";
import { randomUUID as uuid } from "node:crypto";
import { ownerResponse, ownerRows, outstanding } from "@/lib/schedule-owner-review";
import { ownerAgreementScopes, saveReviewDraft } from "@/lib/schedule-agreement.server";
import { emptyDraft } from "@/lib/schedule-review-mobile";
import { agreementCommand, type OwnerReview } from "@/lib/schedule-agreement";
import { planPublish } from "@/lib/schedule-publish";

const first = uuid(),
  second = uuid(),
  date = "2099-01-02",
  id = uuid();
const slot = { date, start: "08:00", end: "13:00", title: "Morning" };
const shift = { ...slot, id, assignment: { kind: "caregiver" as const, family_member_id: first } };
const draft = { shifts: [shift] };
const view: OwnerReview = {
  familyId: uuid(),
  agreementId: uuid(),
  month: "2099-01",
  version: 2,
  role: "owner",
  draftId: uuid(),
  draftRevision: 3,
  status: "awaiting_owner",
  required: [first, second],
  accepted: [first],
  comments: [],
  draft,
  ops: planPublish(draft, []).ops,
  timeZone: "UTC",
  counter: { memberId: first, changes: [{ id, before: { ...slot, start: "09:00" }, after: slot }] },
};
it("accepts without replacing the schedule, and requires a new offer after editing", () => {
  expect(outstanding(view)).toEqual([second]);
  const ok = ownerResponse(view, emptyDraft(), uuid());
  expect(ok.action).toBe("accept");
  expect(ok).not.toHaveProperty("draft");
  const edits = emptyDraft();
  edits.edits[id] = { kind: "change", ...slot, id, end: "14:00" };
  edits.comments[date] = "Please confirm";
  edits.recipients = { [date]: second };
  const revision = agreementCommand.parse(ownerResponse(view, edits, uuid()));
  expect(revision).toMatchObject({
    action: "revise",
    version: 2,
    draft: { shifts: [{ id, assignment: shift.assignment, end: "14:00" }] },
    comments: [{ memberId: second, date }],
  });
  expect(draft.shifts[0]?.end).toBe("13:00");
  expect(() => ownerResponse({ ...view, status: "published" }, edits, uuid())).toThrow();
});
it("preserves published occurrence identity on removal", () => {
  const eventId = uuid(),
    existing = {
      eventId,
      occurrenceKey: "original",
      startAt: date + "T08:00:00Z",
      splitFromDate: null,
      splitFromEventId: null,
    };
  const edits = emptyDraft();
  edits.edits[id] = { kind: "remove", id };
  const cmd = ownerResponse(
    { ...view, draft: { shifts: [{ ...shift, existing }] } },
    edits,
    uuid(),
  );
  expect(cmd).toMatchObject({
    action: "revise",
    draft: { shifts: [], removals: [{ id, existing }] },
  });
});
it("restores a declined addition with its original caregiver", () => {
  const removed = {
    ...view,
    ops: [],
    draft: { shifts: [] },
    counter: { memberId: first, changes: [{ id, before: slot, after: null }] },
  };
  expect(ownerRows(removed, emptyDraft())[0]).toMatchObject({ kind: "removed", editable: true });
  const edits = emptyDraft();
  edits.edits[id] = { kind: "change", id, ...slot };
  expect(ownerResponse(removed, edits, uuid())).toMatchObject({ draft: { shifts: [shift] } });
});
it("keeps private drafts and discovery unavailable while disabled", async () => {
  const db = { from: vi.fn() };
  await expect(ownerAgreementScopes(db, uuid(), view.familyId)).rejects.toThrow("disabled");
  await expect(saveReviewDraft(db, uuid(), {})).rejects.toThrow("disabled");
  expect(db.from).not.toHaveBeenCalled();
});

it("uses the prior offer for countered additions and shows unchanged shifts read-only", () => {
  const other = { ...shift, id: uuid(), start: "16:00", end: "19:00" };
  const review = { ...view, draft: { shifts: [shift, other] } };
  expect(ownerRows(review, emptyDraft())).toMatchObject([
    { kind: "modified", id, editable: true, slot: { start: "08:00" } },
    { kind: "confirmed", id: other.id, editable: false, slot: { start: "16:00" } },
  ]);
  const edits = emptyDraft();
  edits.edits[id] = { kind: "change", id, ...slot, start: "08:30" };
  expect(ownerRows(review, edits)).toHaveLength(2);
  expect(ownerRows(review, edits)[0]?.slot.start).toBe("08:30");
});

it("highlights only the counter's changes while keeping both offered shifts editable", () => {
  const evening = { ...shift, id: uuid(), start: "16:30", end: "18:45" };
  const offered = { shifts: [shift, evening] };
  const review = { ...view, draft: offered, ops: planPublish(offered, []).ops };
  const edits = emptyDraft();
  expect(ownerRows(review, edits)).toMatchObject([
    { id, kind: "modified", editable: true },
    { id: evening.id, kind: "confirmed", editable: true },
  ]);
  expect(
    ownerRows({ ...review, counter: { memberId: first, changes: [] } }, edits).map(
      (row) => row.kind,
    ),
  ).toEqual(["confirmed", "confirmed"]);
  edits.edits[evening.id] = {
    kind: "change",
    id: evening.id,
    ...slot,
    start: "17:15",
    end: "19:00",
  };
  edits.edits[id] = { kind: "remove", id };
  expect(ownerRows(review, edits)).toMatchObject([
    { id, kind: "removed" },
    { id: evening.id, kind: "modified", slot: { start: "17:15" } },
  ]);
  expect(ownerResponse(review, edits, uuid())).toMatchObject({
    action: "revise",
    draft: { shifts: [{ id: evening.id, start: "17:15", end: "19:00" }] },
  });
});

it("keeps untouched owner occurrences throughout negotiation and uses the full published month", () => {
  const live = { ...slot, start: "09:00", endDate: date, allDay: false };
  const confirmed = [
    { ...live, caption: "A", coveredByProposal: true },
    // Identical original time and title, distinct occurrence and caregiver.
    { ...live, caption: "B", coveredByProposal: false },
    {
      ...live,
      date: "2099-01-07",
      endDate: "2099-01-07",
      title: "Standing",
      caption: "A",
      coveredByProposal: false,
    },
  ];
  for (const status of ["awaiting_owner", "awaiting_caregivers", "publishing"] as const) {
    expect(ownerRows({ ...view, confirmed, status }, emptyDraft())).toMatchObject([
      { id, kind: "modified", slot: { start: "08:00" } },
      { kind: "confirmed", editable: false, caption: "B" },
      { kind: "confirmed", editable: false, slot: { title: "Standing" } },
    ]);
  }
  const published = ownerRows(
    {
      ...view,
      confirmed: [{ ...confirmed[0]!, start: "08:00" }, ...confirmed.slice(1)],
      status: "published",
    },
    emptyDraft(),
  );
  expect(published.map((r) => r.slot.title)).toEqual(["Morning", "Morning", "Standing"]);
  expect(published.every((r) => r.kind === "confirmed" && !r.editable)).toBe(true);
});

it("shows only actionable multi-caregiver counts and shows comments inline only on desktop", () => {
  const render = (data: OwnerReview) =>
    renderToStaticMarkup(
      createElement(OwnerScheduleReview, {
        view: data,
        user: "owner",
        drafts: new ReviewDrafts(),
        saveDraft: async () => 1,
        send: async () => {},
        retry: async () => {},
        refresh: () => {},
      }),
    );
  const active = render({
    ...view,
    comments: [{ memberId: first, author: "caregiver", date, text: "Day only", version: 2 }],
  });
  expect(active).toContain("1 of 2 approved");
  expect(active).toContain("bg-member-amber-soft");
  expect(active).toMatch(/hidden [^"]*lg:line-clamp-2[^<]*<strong>[^<]*<\/strong> · Day only/);
  expect(active.indexOf("1 of 2 approved")).toBeLessThan(active.indexOf("Monday,"));
  expect(active).not.toContain("1 changed");
  expect(active).toContain("sticky bottom-0");
  const waiting = render({
    ...view,
    status: "awaiting_caregivers",
    names: { [first]: "Alex" },
    required: [first],
    accepted: [],
  });
  expect(waiting).toContain("Waiting for Alex");
  expect(waiting).not.toContain("of 1 approved");
  expect(waiting).not.toContain("Accept Revised Schedule");
  expect(waiting).toContain("Modified Alex Morning");
});
