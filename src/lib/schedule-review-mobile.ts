import type {
  AgreementCommand,
  OwnerReview,
  Recovery,
  RecoveryInput,
  AgreementStatus,
  CaregiverCounter,
  CaregiverReview,
  ReviewSlot,
} from "./schedule-agreement";

export type Edit = CaregiverCounter["edits"][number];
export type Exceptions = Recovery["draft"];
export type PersistDraft = (input: RecoveryInput) => Promise<number>;
export type Response = Extract<AgreementCommand, { action: "accept" | "counter" }>;
export type DraftSession = {
  draft: Exceptions;
  revision?: number;
  sync?: "saving" | "saved" | "conflict" | "restored";
  request?: Response;
  pending?: boolean;
  completed?: boolean;
};
export const emptyDraft = (): Exceptions => ({ edits: {}, comments: {} });
export const statuses: Record<AgreementStatus, string> = {
  awaiting_owner: "Changes sent. Waiting for the owner to respond.",
  awaiting_caregivers: "Waiting for the other caregivers to respond.",
  agreed: "Schedule agreed. Publication is queued.",
  publishing: "Publishing the agreed schedule…",
  publication_failed: "Publication failed. Your response is saved. The owner can retry.",
  published: "Published to your calendar.",
};
export function editable(view: CaregiverReview) {
  return view.status === "awaiting_caregivers" && !view.accepted;
}
export function sessionKey(user: string, v: CaregiverReview | OwnerReview) {
  return [user, v.familyId, v.month, v.agreementId, v.version].join("/");
}
export function responseFor(view: CaregiverReview, draft: Exceptions, requestId: string): Response {
  if (!editable(view)) throw Error("This schedule is no longer available for review.");
  const { familyId, month, agreementId, version } = view;
  const scope = { familyId, month, agreementId, version, requestId };
  const comments = Object.entries(draft.comments)
    .filter(([, text]) => text.trim())
    .map(([date, text]) => ({ date, text: text.trim() }));
  const edits = Object.values(draft.edits);
  if (!edits.length && !comments.length) return { ...scope, action: "accept" };
  for (const edit of edits) {
    if (
      edit.kind !== "add" &&
      !view.changes.some(
        (c) => c.editable && c.id === edit.id && (edit.kind !== "remove" || !!c.after),
      )
    )
      throw Error("Refresh the schedule to review this shift.");
    if (
      edit.kind !== "remove" &&
      (!edit.start ||
        !edit.end ||
        edit.end <= edit.start ||
        !edit.title.trim() ||
        !edit.date.startsWith(month + "-"))
    )
      throw Error("Check the shift title and times. End must be after start.");
  }
  return { ...scope, action: "counter", edits, comments };
}
export type DayRow = {
  id: string;
  slot: ReviewSlot;
  kind: "confirmed" | "proposed" | "requested";
  removed?: boolean;
  caption?: string;
  editable: boolean;
};
export function scheduleRows(
  v: Pick<CaregiverReview, "status" | "confirmed" | "changes">,
  draft: Exceptions,
): DayRow[] {
  const rows: DayRow[] = [];
  const published = v.status === "published";
  const confirmed = v.confirmed ?? [];
  confirmed.forEach((s, i) =>
    rows.push({ id: "live-" + i, slot: s, kind: "confirmed", editable: false }),
  );
  if (published && v.confirmed) return rows;
  for (const { id, before, after, editable } of v.changes) {
    if (before && !published && !v.confirmed)
      rows.push({ id: "before-" + id, slot: before, kind: "confirmed", editable: false });
    if (published) {
      if (after) rows.push({ id, slot: after, kind: "confirmed", editable: false });
      continue;
    }
    const edit = draft.edits[id];
    const slot = after ?? before;
    if (!slot) continue;
    const kind = v.status === "awaiting_owner" ? "requested" : "proposed";
    rows.push({ id, slot, kind, removed: !after, editable: editable && !edit });
    if (edit)
      rows.push({
        id,
        slot: edit.kind === "remove" ? slot : edit,
        kind: "requested",
        removed: edit.kind === "remove",
        editable: true,
      });
  }
  for (const [id, edit] of Object.entries(draft.edits))
    if (edit.kind === "add") rows.push({ id, slot: edit, kind: "requested", editable: true });
  return rows;
}

// Volatile workspace cache. Recovery is only supplied by an authenticated read.
export class ReviewDrafts {
  family = "";
  selection = new Map<string, string>();
  private sessions = new Map<string, DraftSession>();
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  get(key: string, recovery?: Recovery) {
    let session = this.sessions.get(key);
    if (!session) {
      session = recovery ? { ...recovery, sync: "restored" } : { draft: emptyDraft() };
      this.sessions.set(key, session);
    }
    return session;
  }
  private set(key: string, session: DraftSession) {
    this.sessions.set(key, session);
    this.listeners.forEach((fn) => fn());
  }
  async persist(key: string, view: CaregiverReview | OwnerReview, save: PersistDraft) {
    const { familyId, month, agreementId, version } = view;
    let current = this.get(key);
    if (current.sync === "saving" || current.sync === "conflict") return;
    this.set(key, { ...current, sync: "saving" });
    // Serialize writes, coalescing edits made during a save. Never overwrite
    // another tab's revision or send after a failed compare-and-swap.
    try {
      for (;;) {
        const revision = await save({
          familyId,
          month,
          agreementId,
          version,
          draft: current.draft,
          revision: current.revision ?? 0,
        });
        const latest = this.get(key);
        const done = latest.draft === current.draft;
        current = { ...latest, revision, sync: done ? "saved" : "saving" };
        this.set(key, current);
        if (done) return;
      }
    } catch {
      this.set(key, { ...this.get(key), sync: "conflict" });
    }
  }
  edit(key: string, draft: Exceptions) {
    const old = this.get(key);
    if (!old.pending && !old.completed) {
      const { request, ...rest } = old;
      this.set(key, { ...rest, draft });
    }
  }
  async send(key: string, view: CaregiverReview, submit: (command: Response) => Promise<void>) {
    const current = this.get(key);
    if (
      current.pending ||
      current.completed ||
      current.sync === "saving" ||
      current.sync === "conflict"
    )
      return;
    const request = current.request ?? {
      ...responseFor(view, current.draft, crypto.randomUUID()),
      recoveryRevision: current.revision ?? 0,
    };
    this.set(key, { ...current, request, pending: true });
    try {
      await submit(request);
      this.set(key, { draft: emptyDraft(), completed: true });
    } catch (e) {
      this.set(key, { ...current, request, pending: false });
      throw e;
    }
  }
}

function short(time: string) {
  if (!time) return "—";
  const hour = Number(time.slice(0, 2));
  return (
    String(hour % 12 || 12) + (time.endsWith(":00") ? "" : time.slice(2)) + (hour >= 12 ? "p" : "a")
  );
}
export function range(s: ReviewSlot) {
  if ("allDay" in s && s.allDay) return "All day";
  return (
    short(s.start) + "–" + short(s.end) + ("endDate" in s && s.endDate !== s.date ? " +1" : "")
  );
}
