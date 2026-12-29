# Schedule agreement UI contract

The feature stays disabled by `scheduleAgreementsEnabled`. The authenticated
server functions reject requests while disabled. The pending SQL stays outside
the migration chain. Direct owner publishing remains independent.

## Work and the authenticated adapter

The existing caregiver Timesheets route hosts Work when enabled. Timesheet
links and Log Hours open the existing Timesheets panel. Other connected
caregivers can select a household and schedule on the Schedule tab.

Use `useServerFn` with exports from `src/lib/schedule-agreement.functions.ts`.
All calls take `{ data }` and obtain the user and database from
`requireSupabaseAuth`. The UI must never pass an actor or an approval list.

- `listWorkSchedules` takes `{familyId}` and returns authorized scopes only.
- `getScheduleAgreement` takes a scope. Caregiver results include confirmed
  shifts from the authorized household calendar. Confirmed shifts are read-only.
- `respondToSchedule` takes an agreement command. The caregiver panel emits
  only accept or counter. No direct publish call follows acceptance.
- `retrySchedulePublication` takes a scope and version. Only the original
  owner may retry. There is no owner review screen in this release.

Drafts live in the persistent workspace, isolated by user, permission generation,
family, month, agreement and version. They survive tab changes. A reload,
sign-out or permission reset clears them. An uncertain retry reuses the same
request ID until the draft changes.

## Offline preview

Run `node preview/schedule/build.mjs` and open `dist/schedule-preview.html`.
The standalone fixture uses the real review components and fictional data.
It simulates responses and uses a placeholder for Timesheets. It has no backend
connection or feature override. February 9 has a time change and a comment,
February 18 has a removal, and empty days support additions.

## Server contract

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
