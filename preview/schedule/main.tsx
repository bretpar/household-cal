import { createRoot } from "react-dom/client";
import { useState } from "react";
import "@/styles.css";
import { CaregiverScheduleReview, WorkHub } from "@/components/CaregiverScheduleReview";
import { ReviewDrafts, sessionKey, statuses } from "@/lib/schedule-review-mobile";
import type { CaregiverReview, AgreementStatus, ReviewSlot } from "@/lib/schedule-agreement";
const month = "2027-02";
function slot(day: number, start = "09:00", end = "15:00"): ReviewSlot {
  return {
    date: month + "-" + String(day).padStart(2, "0"),
    start,
    end,
    title: "After-school care",
  };
}
const sample: CaregiverReview = {
  familyId: crypto.randomUUID(),
  agreementId: crypto.randomUUID(),
  role: "caregiver",
  month,
  version: 2,
  accepted: false,
  status: "awaiting_caregivers",
  timeZone: "America/Los_Angeles",
  comments: [
    {
      author: "owner",
      version: 2,
      date: slot(9).date,
      text: "Could you stay an extra hour on Tuesday?",
    },
  ],
  confirmed: [2, 4, 9, 11, 16, 18].map((day) => ({
    ...slot(day),
    endDate: slot(day).date,
    allDay: false,
  })),
  changes: [
    { id: crypto.randomUUID(), before: slot(9), after: slot(9, "09:00", "16:00"), editable: true },
    { id: crypto.randomUUID(), before: null, after: slot(9, "16:30", "18:45"), editable: true },
    { id: crypto.randomUUID(), before: slot(18), after: null, editable: true },
    ...[12, 19, 23, 25, 26].map((day) => ({
      id: crypto.randomUUID(),
      before: null,
      after: slot(day, "13:00", "17:00"),
      editable: true,
    })),
  ],
};
export function Preview() {
  const [drafts, setDrafts] = useState(() => new ReviewDrafts());
  const [v, set] = useState(sample);
  const [sent, show] = useState("");
  function reset(status: AgreementStatus) {
    show("");
    setDrafts(new ReviewDrafts());
    set({
      ...sample,
      status,
      accepted: status !== "awaiting_caregivers",
      ...(status === "published" ? { confirmed: published() } : {}),
    });
  }
  function published() {
    return [
      ...sample.confirmed!.filter((s) => !sample.changes.some((c) => c.before?.date === s.date)),
      ...sample.changes.flatMap((c) =>
        c.after ? [{ ...c.after, endDate: c.after.date, allDay: false }] : [],
      ),
    ];
  }
  return (
    <main style={{ maxWidth: 430, margin: "auto", padding: 16 }}>
      <header className="mb-3 flex items-center justify-between">
        <span className="text-xs text-muted-foreground">Offline preview</span>
      </header>
      <WorkHub
        initial="schedule"
        scheduleCount={v.status === "awaiting_caregivers" ? 1 : 0}
        guides={
          <p className="text-sm text-muted-foreground">
            Help guides are outside this offline demo.
          </p>
        }
        timesheets={
          <p>
            Timesheets are outside this offline demo. Return to Schedule to continue your draft.
          </p>
        }
        schedule={
          <div className="space-y-3">
            <strong>The Bennett family</strong>
            <CaregiverScheduleReview
              key={sessionKey("demo", v)}
              user="demo"
              view={v}
              drafts={drafts}
              refresh={() => set({ ...v })}
              onSend={async (cmd) => {
                if (cmd.action === "accept") {
                  reset("published");
                  return;
                }
                const changes = [...v.changes];
                for (const edit of cmd.edits) {
                  if (edit.kind === "add")
                    changes.push({
                      id: crypto.randomUUID(),
                      before: null,
                      after: edit,
                      editable: true,
                    });
                  else {
                    const i = changes.findIndex((c) => c.id === edit.id);
                    const original = changes[i]!;
                    if (edit.kind === "remove" && !original.before) changes.splice(i, 1);
                    else changes[i] = { ...original, after: edit.kind === "remove" ? null : edit };
                  }
                }
                show("Demo only · No message was sent.");
                set({
                  ...v,
                  status: "awaiting_owner",
                  accepted: true,
                  version: v.version + 1,
                  changes,
                  comments: [
                    ...v.comments,
                    ...cmd.comments.map((c) => ({
                      ...c,
                      author: "caregiver" as const,
                      version: v.version + 1,
                    })),
                  ],
                });
              }}
            />
            {sent && <p className="text-xs">{sent}</p>}
          </div>
        }
      />
      <footer className="mt-5 space-y-3 border-t pt-4 text-sm">
        <label>
          Preview state{" "}
          <select
            className="rounded-lg border p-2"
            value={v.status}
            onChange={(e) => reset(e.target.value as AgreementStatus)}
          >
            {Object.keys(statuses).map((s) => (
              <option key={s} value={s}>
                {s.replaceAll("_", " ")}
              </option>
            ))}
          </select>
        </label>
        <button className="block underline" onClick={() => reset("awaiting_caregivers")}>
          Reset demo
        </button>
      </footer>
    </main>
  );
}
createRoot(document.getElementById("root")!).render(<Preview />);
