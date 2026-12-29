import { expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import {
  agreementCommand,
  type CaregiverReview,
  type AgreementStatus,
} from "@/lib/schedule-agreement";
import {
  emptyDraft,
  ReviewDrafts,
  responseFor,
  sessionKey,
  editable,
  scheduleRows,
  statuses,
} from "@/lib/schedule-review-mobile";
import { listCaregiverAgreements } from "@/lib/schedule-agreement.server";
import { scheduleAgreementsEnabled } from "@/lib/schedule-agreement-gate";
import { calendarMonthGrid } from "@/lib/calendar-month-grid";

const id = randomUUID(),
  date = "2099-01-05";
const slot = { date, start: "10:00", end: "12:00", title: "Care" };
const view: CaregiverReview = {
  role: "caregiver",
  familyId: randomUUID(),
  month: "2099-01",
  agreementId: randomUUID(),
  version: 4,
  accepted: false,
  status: "awaiting_caregivers",
  timeZone: "UTC",
  comments: [],
  changes: [{ id, before: { ...slot, start: "09:00" }, after: slot, editable: true }],
};

it("leaves the Work adapter disabled and blocks discovery before database access", async () => {
  expect(scheduleAgreementsEnabled).toBe(false);
  const rpc = vi.fn();
  await expect(
    listCaregiverAgreements({ from: vi.fn(), rpc }, randomUUID(), view.familyId),
  ).rejects.toThrow("disabled");
  expect(rpc).not.toHaveBeenCalled();
});
it("accepts exactly the displayed version and sends comments as a counter", () => {
  const requestId = randomUUID();
  expect(responseFor(view, emptyDraft(), requestId)).toEqual({
    requestId,
    action: "accept",
    familyId: view.familyId,
    agreementId: view.agreementId,
    month: view.month,
    version: 4,
  });
  const msg = responseFor(
    view,
    { edits: {}, comments: { [date]: "  Could we start later? " } },
    requestId,
  );
  expect(agreementCommand.parse(msg)).toMatchObject({
    action: "counter",
    edits: [],
    comments: [{ date, text: "Could we start later?" }],
  });
});
it("keeps the three layers separate and sends only caregiver edits", () => {
  const draft = emptyDraft();
  draft.edits[id] = { kind: "change", id, ...slot, end: "14:00" };
  expect(scheduleRows(view, draft).map((r) => [r.kind, r.editable])).toEqual([
    ["confirmed", false],
    ["proposed", false],
    ["requested", true],
  ]);
  expect(view.changes[0]?.after?.end).toBe("12:00");
  draft.edits[id] = { kind: "remove", id };
  draft.edits["new"] = { kind: "add", ...slot };
  expect(agreementCommand.parse(responseFor(view, draft, randomUUID()))).toMatchObject({
    action: "counter",
    edits: [
      { kind: "remove", id },
      { kind: "add", ...slot },
    ],
  });
  expect(() => responseFor({ ...view, changes: [] }, draft, randomUUID())).toThrow();
  expect(scheduleRows({ ...view, status: "published", confirmed: [] }, draft)).toEqual([]);
});
it("locks all other states and accepted caregivers", () => {
  for (const status of Object.keys(statuses) as AgreementStatus[]) {
    expect(editable({ ...view, status })).toBe(status === "awaiting_caregivers");
    expect(editable({ ...view, status, accepted: true })).toBe(false);
  }
});
it("retains drafts through navigation and isolates users, families and revisions", () => {
  const store = new ReviewDrafts(),
    key = sessionKey("a", view);
  store.edit(key, { edits: {}, comments: { [date]: "Draft" } });
  for (const other of [
    sessionKey("b", view),
    sessionKey("a", { ...view, familyId: randomUUID() }),
    sessionKey("a", { ...view, version: 5 }),
  ])
    expect(store.get(other).draft).toEqual(emptyDraft());
  expect(store.get(key).draft.comments[date]).toBe("Draft");
});
it("suppresses concurrent and completed submissions and retries an uncertain response identically", async () => {
  const store = new ReviewDrafts(),
    key = sessionKey("a", view);
  const submit = vi.fn().mockRejectedValueOnce(Error("lost")).mockResolvedValue(undefined);
  const first = store.send(key, view, submit);
  await store.send(key, view, submit);
  await expect(first).rejects.toThrow("lost");
  await store.send(key, view, submit);
  await store.send(key, view, submit);
  expect(submit).toHaveBeenCalledTimes(2);
  expect(submit.mock.calls[0]).toEqual(submit.mock.calls[1]);
});
it("shares complete weeks with both mobile month starts", () => {
  for (const start of [0, 1] as const) {
    const grid = calendarMonthGrid(new Date(2027, 1, 1), start);
    expect(grid.days[0]?.getDay()).toBe(start);
    expect(grid.days.length).toBe(start === 1 ? 28 : 35);
  }
});

it("rejects a second removal for a shift the family already proposed removing", () => {
  const removed = { ...view, changes: [{ id, before: slot, after: null, editable: true }] };
  const draft = emptyDraft();
  draft.edits[id] = { kind: "remove", id };
  expect(() => responseFor(removed, draft, randomUUID())).toThrow();
  draft.edits[id] = { kind: "change", id, ...slot };
  expect(responseFor(removed, draft, randomUUID()).action).toBe("counter");
});

it("serializes private saves, restores after remount, and blocks conflicts", async () => {
  const store = new ReviewDrafts(),
    key = sessionKey("me", view);
  const one = { edits: {}, comments: { [date]: "1" } },
    two = { edits: {}, comments: { [date]: "12" } };
  store.edit(key, one);
  const save = vi.fn().mockResolvedValueOnce(1).mockResolvedValueOnce(2);
  const writing = store.persist(key, view, save);
  store.edit(key, two);
  await store.persist(key, view, save);
  await writing;
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.calls[1]?.[0]).toMatchObject({
    revision: 1,
    draft: two,
    version: view.version,
    familyId: view.familyId,
  });
  const restored = new ReviewDrafts();
  expect(restored.get(key, { revision: 2, draft: two })).toMatchObject({
    draft: two,
    sync: "restored",
  });
  restored.edit(key, one);
  await restored.persist(key, view, async () => {
    throw Error("Conflict");
  });
  expect(restored.get(key).sync).toBe("conflict");
  const submit = vi.fn();
  await restored.send(key, view, submit);
  expect(submit).not.toHaveBeenCalled();
});
