import type { AgreementScope, PublicationStatus } from "./schedule-agreement";
import {
  canonical,
  check,
  checkedPlan,
  type Snapshot,
  type State,
} from "./schedule-agreement-engine.server";

// Internal worker. Only the service adapter supplies the leased immutable snapshot.
// Never take an owner, plan, approval list or publishing identity from a client.
export interface PublicationStore {
  claim(): Promise<{ status: PublicationStatus; token?: string; state?: State }>;
  plan(state: State): Promise<Snapshot>;
  finish(token: string, ready: boolean): Promise<PublicationStatus>;
  status(): Promise<PublicationStatus>;
}

export async function publishFinalAgreement(
  scope: AgreementScope,
  store: PublicationStore,
): Promise<PublicationStatus> {
  const { status, token, state } = await store.claim();
  if (!token) return status;
  try {
    check(
      state &&
        state.status === "agreed" &&
        state.familyId === scope.familyId &&
        state.month === scope.month &&
        state.agreementId === scope.agreementId &&
        state.required.length &&
        state.required.every((id) => state.accepted.includes(id) && state.roster[id]),
    );
    const fresh = await store.plan(state);
    const { ops, versions, source, timeZone } = state;
    check(
      fresh.draft.id === state.draftId &&
        fresh.draft.revision === state.draftRevision &&
        canonical(fresh.draft.content) === canonical(state.draft) &&
        canonical(checkedPlan(fresh)) === canonical({ ops, versions, source, timeZone }),
    );
    return await store.finish(token, true);
  } catch {
    // The batch might already have committed. Failure is conditional on the same
    // active lease and returns the durable result if the response was lost.
    try {
      return await store.finish(token, false);
    } catch {
      return store.status();
    }
  }
}
