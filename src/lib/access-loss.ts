export type AccessLoss =
  | { kind: "session"; userId: string | null }
  | { kind: "household"; userId: string; familyId: string };

type AccessLossListener = (loss: AccessLoss) => void;

const listeners = new Set<AccessLossListener>();
let pending: AccessLoss[] = [];

/** Auth failures without an HTTP status are usually offline/network failures. */
export function isConfirmedSessionError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const status = "status" in error ? Number(error.status) : null;
  if (status === 401 || status === 403) return true;
  const code = "code" in error && typeof error.code === "string" ? error.code : "";
  return ["bad_jwt", "invalid_jwt", "session_not_found", "refresh_token_not_found"].includes(code);
}

/** Reports only server/local confirmation, never a transient verification failure. */
export function reportAccessLoss(loss: AccessLoss): void {
  if (listeners.size === 0) {
    // The root registers after the first guard effect; retain that initial result.
    if (loss.kind === "session") pending = pending.filter(item => item.kind !== "session");
    pending.push(loss);
    if (pending.length > 20) pending.shift();
    return;
  }
  listeners.forEach(listener => listener(loss));
}

export function subscribeAccessLoss(listener: AccessLossListener): () => void {
  listeners.add(listener);
  if (pending.length) {
    const queued = pending;
    pending = [];
    queued.forEach(listener);
  }
  return () => void listeners.delete(listener);
}
