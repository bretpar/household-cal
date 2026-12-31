# Schedule agreement UI contract

Production sets `VITE_SCHEDULE_AGREEMENTS=true`. Migration `0111` also requires a household
allowlist row. Migration `0113` enrolls each household once when it has an owner or editor.
Removing the allowlist row pauses that household even after membership changes.
Keep the private enrollment marker. Restoring a row resumes access.
To disable globally, rebuild and deploy with the flag unset in both client and server.
To return to pilot enrollment only, first suspend the enrollment trigger through the tracked
migration runner and remove only non-pilot allowlist rows using `schedule_private.enrollments`.
Keep agreements, approvals, publication records and events intact.

Published caregiver reviews show their own agreed terms even without calendar access.
`agreedOccurrence` marks a visible copy of a negotiated shift so it appears once.
Calendar-only history remains subject to calendar permissions.
 See [controlled release](schedule-agreement-release.md). Direct owner
publishing remains independent. Use `getReviewHouseholds` without a payload
for the current account's eligible household IDs. Membership, role and
agreement checks still apply to each operation.

## Work and the authenticated adapter

The existing caregiver Timesheets route hosts Work when enabled. Timesheet
links and Log Hours open the existing Timesheets panel. Other connected
caregivers can select a household and schedule under Work → Schedules.

Use `useServerFn` with exports from `src/lib/schedule-agreement.functions.ts`.
All calls take `{ data }` and obtain the user and database from
`requireSupabaseAuth`. The UI must never pass an actor or an approval list.

- `listWorkSchedules` takes `{familyId}` and returns authorized scopes only.
- `getScheduleAgreement` takes a scope. Caregiver results include confirmed
  shifts from the authorized household calendar. Confirmed shifts are read-only.
- `respondToSchedule` takes an agreement command. The caregiver panel emits
  only accept or counter. No direct publish call follows acceptance.
- `retrySchedulePublication` takes a scope and version. Only the current
  Schedule Manager may retry.
- `listOwnerSchedules` takes `{familyId}` and lists household agreements for owners and
  editors. Activities → Schedules shows the latest caregiver changes,
  day comments, and approvals. Accept sends the unchanged version. Editing
  creates a new offer that requires fresh caregiver approvals. The member
  picker sets the recipient of additions and the comment for that day.
- `saveScheduleResponseDraft` saves private exceptions with the agreement
  scope, version and prior private revision. `getScheduleAgreement` returns
  recovery data only for the signed-in participant whose turn it is.

Unsent edits stay in memory while saving. Wait for **Private draft saved**
before closing the app. The server stores acknowledged edits by account,
household, month, agreement and version. No plaintext device cache is used.
A response carries `recoveryRevision` (zero without a saved draft), so stale
tabs cannot discard newer edits. Submitting clears that actor's draft.
A new version invalidates all older drafts. A failed save blocks submission
until reload. Reopening requires current membership and a matching roster.

## Monthly agreements and manager access

Migration 0112 adds one occupied month per household. An existing proposal returns the current agreement scope. Open that review, or open the regular calendar for a published month. Publication failures keep the month reserved for retry. Direct publishing permissions are unchanged.

- `manageSchedule({data:{familyId}})` returns the manager, permissions and eligible choices. A sole eligible parent is selected automatically. With multiple parents an owner chooses in household settings. Send `change: {action:"assign", manager, expected}` with the previously read manager ID or null. Outstanding reviews transfer without changing terms, approval version or private draft ownership. Refetch notices and reviews. Other parents receive `readOnly` and cannot act.
- Only the current manager can cancel a pending negotiation with `change: {action:"cancel", month, agreementId, version, seq}`. Reload the draft for a replacement. The previous log remains available for audit.
- Both list calls return month entries with status, version, sequence and `needsResponse`. Use `scopeOf` for strict review inputs. Prioritize the actionable month. The history selector follows the approval action. Published months are read-only.
- For earlier months without an agreement, `getCalendarHistory` accepts `{familyId, month, caregiver}` and returns only permitted shift slots without approval metadata. Mobile creation routes to the desktop notice, an existing review or the regular calendar.

## Offline preview

Run `node preview/schedule/build.mjs` and open `dist/owner-review.html`
or `dist/schedule-preview.html`. The owner fixture offers one- and two-caregiver
cases. Neither preview connects to the private recovery store.
The standalone fixture uses the real review components and fictional data.
It simulates responses and uses a placeholder for Timesheets. It has no backend
connection or feature override. February 9 has a time change and a comment,
February 18 has a removal, and empty days support additions.

## Server contract

- `readAgreement(db, userId, scope)` returns `OwnerReview | CaregiverReview`.
  Scope contains `familyId`, household-local `month` (YYYY-MM) and `agreementId`.
  Use the role discriminator. A caregiver sees only their own before/after
  slots and comments. Both sides of a reassignment must approve. Only the
  Schedule Manager can revise a reassignment.
- `submitAgreement(db, userId, command)` returns `AgreementReceipt`. Send scope
  and a fresh UUID `requestId` for each intent. Reuse the identical command
  after an uncertain response. Reload after a stale response or replay.
- Desktop Send for Review uses the same readiness checks as direct publishing.
  `propose` reuses the server-issued `previewId` for the agreement and request
  IDs and checks its owner, plan and event versions. Include `draftId`, `draftRevision` and
  addressed day comments. Subsequent commands require the displayed `version`.
- `counter` sends caregiver edits (add, change or remove) and day comments.
  Only edit rows marked editable. `revise` sends the manager's replacement
  ScheduleDraft and/or addressed comments. Use the existing draft helpers for
  mobile exceptions and full scheduling. Send empty arrays when appropriate.
- `accept` takes no edits. An offer counts as its author's approval. Every new
  version resets prior approvals. All affected caregivers, including previous
  assignees, must approve that exact version. Refresh on concurrent changes.
- `retryAgreementPublication(db, userId, { ...scope, version })` is restricted
  to the Schedule Manager. It rechecks the immutable version and never
  substitutes a newer draft. Use the regular calendar for individual adjustments after publication.

## Rendering the returned status

| Status | UI behavior |
| --- | --- |
| awaiting_owner | Schedule Manager can accept or revise. |
| awaiting_caregivers | Outstanding caregivers can accept or counter. |
| agreed | All approvals recorded. Publication queued. Refresh status. |
| publishing | A worker has claimed the batch. Refresh status. |
| publication_failed | Keep approvals. Offer the manager retry after resolving the cause. |
| published | Refresh calendar and draft. No further agreement actions. |

Final acceptance starts publication automatically. Never call direct publishing
on behalf of a caregiver. Only published confirms the local calendar commit.
Google delivery and timesheet reconciliation continue independently. The hourly
recovery job can reclaim interrupted work after a two-minute lease and retry
failed work after five minutes on its next pass. No client polling is required
to drive publication.

## Notifications and action indicators (disabled)

- Use authenticated `getScheduleNotices({data:{role,families,notice?}})` for the
  verified account. The server checks current household membership, roster,
  recipient, version and draft. An empty targeted result means unavailable.
  Never substitute another household, month or version.
- Today cards and email use `/activities?tab=reviews&notice=<uuid>` for owners
  and `/caregiver/timesheets?notice=<uuid>` for caregivers. The opaque ID grants
  no access. Review loading and responses use the existing agreement adapters.
- Count only `review` rows in Activities or Work alongside Timesheets. Invalidate
  after responding and refresh on focus and every 30 seconds while active.
  Publication cards are informational for seven days or until the recipient
  calls `dismissPublication({data:id})`.
- `scheduleEmailPreferences({data:{familyId,change?}})` reads personal settings.
  To update one, pass `change: {kind: "review" | "published", enabled: boolean}`.
  Both default on. Opting out cancels queued mail and keeps in-app actions.
  Timesheet settings, iOS push consent and app-icon counts remain independent.
- Migration `0111` records notices with each transition and only creates publication
  notices on successful protected publication. Delivery uses verified addresses,
  generic email content and a stable per-notice provider key. The hourly job
  recovers interrupted delivery with five-minute leases, at most five attempts
  within 24 hours, and a final eligibility check. No recurring reminders.
