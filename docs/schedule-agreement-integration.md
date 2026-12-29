# Schedule agreement UI contract

The backend is disabled. No browser RPC or UI endpoint is registered. The SQL in
`db/schedule-agreement.pending.sql` is outside the migration chain. Keep the
existing direct Schedule Creator publish flow independent of agreements.

## Future authenticated adapter

Import client types and validators from `src/lib/schedule-agreement.ts`. Only a
server adapter may import `schedule-agreement.server.ts`. Supply the authenticated
session database and user ID from middleware. Never forward client-supplied
actors, approval sets, event versions, service credentials or publication plans.

- `readAgreement(db, userId, scope)` returns `OwnerReview | CaregiverReview`.
  Scope contains `familyId`, household-local `month` (YYYY-MM) and `agreementId`.
  Use the role discriminator. A caregiver sees only their own before/after
  slots and comments. Both sides of a reassignment must approve. Only the
  originating owner can revise a reassignment.
- `submitAgreement(db, userId, command)` returns `AgreementReceipt`. Send scope
  and a fresh UUID `requestId` for each intent. Reuse the identical command
  after an uncertain response. Reload after a stale response or replay.
- `propose` uses a new agreement UUID, saved `draftId`, `draftRevision` and
  addressed day comments. Subsequent commands require the displayed `version`.
- `counter` sends caregiver edits (add, change or remove) and day comments.
  Only edit rows marked editable. `revise` sends the owner's replacement
  ScheduleDraft and/or addressed comments. Use the existing draft helpers for
  mobile exceptions and full scheduling. Send empty arrays when appropriate.
- `accept` takes no edits. An offer counts as its author's approval. Every new
  version resets prior approvals. All affected caregivers, including previous
  assignees, must approve that exact version. Refresh on concurrent changes.
- `retryAgreementPublication(db, userId, { ...scope, version })` is restricted
  to the originating owner. It rechecks the immutable version and never
  substitutes a newer draft. Changed terms require a new agreement.

## Rendering the returned status

| Status | UI behavior |
| --- | --- |
| awaiting_owner | Owner can accept or revise. |
| awaiting_caregivers | Outstanding caregivers can accept or counter. |
| agreed | All approvals recorded. Publication queued. Refresh status. |
| publishing | A worker has claimed the batch. Refresh status. |
| publication_failed | Keep approvals. Offer the owner retry after resolving the cause. |
| published | Refresh calendar and draft. No further agreement actions. |

Final acceptance starts publication automatically. Never call direct publishing
on behalf of a caregiver. Only published confirms the local calendar commit.
Google delivery and timesheet reconciliation continue independently. The hourly
recovery job can reclaim interrupted work after a two-minute lease and retry
failed work after five minutes on its next pass. No client polling is required
to drive publication.
