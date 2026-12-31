import { createRoot } from "react-dom/client";
import { useState } from "react";
import "@/styles.css";
import { OwnerScheduleReview } from "@/components/OwnerScheduleReview";
import { ReviewDrafts, sessionKey } from "@/lib/schedule-review-mobile";
import type { OwnerReview, ReviewSlot } from "@/lib/schedule-agreement";
import { planPublish } from "@/lib/schedule-publish";

const uuid = () => crypto.randomUUID();
const mia = uuid(),
  noa = uuid(),
  month = "2027-02";
const slot = (day: number, start = "09:00", end = "15:00"): ReviewSlot => ({
  date: month + "-" + String(day).padStart(2, "0"),
  start,
  end,
  title: "School pickup",
});
const proposal = (s: ReviewSlot, member = mia) => ({
  ...s,
  id: uuid(),
  assignment: { kind: "caregiver" as const, family_member_id: member },
});
const later = proposal(slot(9, "10:00", "16:00"));
const extra = proposal(slot(12, "13:00", "17:00"));
const draft = {
  shifts: [
    later,
    proposal(slot(9, "16:30", "18:45")),
    extra,
    proposal(slot(16), noa),
    proposal(slot(23), noa),
    proposal(slot(25)),
  ],
};
const initial: OwnerReview = {
  role: "owner",
  familyId: uuid(),
  month,
  agreementId: uuid(),
  draftId: uuid(),
  draftRevision: 5,
  version: 2,
  status: "awaiting_owner",
  timeZone: "America/Los_Angeles",
  names: { [mia]: "Mia Chen", [noa]: "Noah Davis" },
  accepted: [mia],
  required: [mia, noa],
  draft,
  ops: planPublish(draft, []).ops,
  counter: {
    memberId: mia,
    changes: [
      { id: later.id, before: slot(9), after: slot(9, "10:00", "16:00") },
      { id: extra.id, before: null, after: slot(12, "13:00", "17:00") },
      { id: uuid(), before: slot(18), after: null },
    ],
  },
  comments: [
    {
      version: 2,
      memberId: mia,
      author: "caregiver",
      date: slot(9).date,
      text: "I can start at ten after class and stay until four.",
    },
  ],
};
export function OwnerPreview() {
  const [v, set] = useState(initial);
  const [store, replace] = useState(() => new ReviewDrafts());
  function reset(single = false) {
    replace(new ReviewDrafts());
    const shifts = draft.shifts.filter((s) => !single || s.assignment.family_member_id === mia);
    set({
      ...initial,
      agreementId: uuid(),
      required: single ? [mia] : [mia, noa],
      draft: { shifts },
      ops: planPublish({ shifts }, []).ops,
    });
  }
  return (
    <main style={{ maxWidth: 430, margin: "auto", padding: 16 }}>
      <header className="mb-4 flex items-center justify-between">
        <h1 className="text-2xl font-bold">Schedule reviews</h1>
        <small>Offline preview</small>
      </header>
      <OwnerScheduleReview
        key={sessionKey("owner", v)}
        user="owner"
        view={v}
        drafts={store}
        send={async (cmd) => {
          if (cmd.action === "accept")
            set({
              ...v,
              status: v.accepted.length === v.required.length ? "published" : "awaiting_caregivers",
            });
          else {
            const next = cmd.draft ?? v.draft;
            const { counter, ...rest } = v;
            set({
              ...rest,
              draft: next,
              ops: planPublish(next, []).ops,
              accepted: [],
              status: "awaiting_caregivers",
              version: v.version + 1,
              comments: [
                ...v.comments,
                ...cmd.comments.map((c) => ({
                  ...c,
                  author: "owner" as const,
                  version: v.version + 1,
                })),
              ],
            });
          }
        }}
        refresh={() => set((current) => ({ ...current }))}
        retry={async () => set({ ...v, status: "published" })}
      />
      <footer className="mt-5 flex justify-between border-t pt-4 text-sm underline">
        <button onClick={() => reset()}>Reset two caregivers</button>
        <button onClick={() => reset(true)}>Try one caregiver</button>
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<OwnerPreview />);
