# iOS push, Phase 2 (backend) — integration notes

Status: source only. Delivery is off, the database change is **not applied**, no APNs request has ever been made.

## Unapplied database change

`drizzle/unapplied/ios_push_phase2.sql` is deliberately outside `drizzle/migrations` and has no journal entry, so nothing applies it automatically. Apply it byte for byte (as one migration) only after explicit authorization and before `IOS_PUSH_ENABLED` is set to `true`.

## Server configuration (all server-only)

`IOS_PUSH_ENABLED` (must be exactly `true`), `APNS_TEAM_ID`, `APNS_KEY_ID`, `APNS_PRIVATE_KEY_P8` (PEM), `APNS_ENVIRONMENT` (`sandbox` | `production`), `PUSH_TOKEN_ENCRYPTION_KEY` (base64, 32 bytes), `PUSH_TOKEN_HMAC_KEY` (base64, 32+ bytes). The topic is fixed in code: `com.ourfamilycalendar.app`. If the flag is not `true` or any value is missing or malformed, registration returns the retryable error, nothing is queued and nothing is sent.

## Server functions (`src/lib/ios-push.functions.ts`)

- `registerIosPush({ bindingId, environment, token, familyId }) -> { bindingId, revision }`
- `revokeIosPush({ bindingId }) -> { ok: true }` (works even while delivery is off)

Unknown fields are rejected. Errors are generic messages: `Invalid request`, `Not allowed`, `Please sign in again`, `This device registration can't be used` (conflict: never retry with the same binding ID), `Try again later` (retryable; also returned while push is off or the hourly registration cap is reached).

## Rules the native client (Phase 1, Codex) must follow

1. Call only from the production iOS WebView, after verified membership and explicit consent; use `src/lib/native-push.ts` `readPushRegistration(scope, getVerifiedMembership)` after sync, after enabling notifications and on `ofc-push-changed`; attach listeners before the first read.
2. A binding ID is a lowercase UUID created once per device opt-in. It belongs to one account, one sign-in session and one APNs environment. A new sign-in session, account or environment needs a **new** binding ID; reusing one returns the conflict error. Revoked binding IDs are permanent tombstones.
3. `familyId` is the household UUID the device should receive timesheet pushes for, or `null` for the private caregiver workspace only. The server never infers connected households: a caregiver connected to a household must register with that household's UUID, and one binding carries one scope. Household pushes are never sent to a `null`-scoped device. Re-registering the same binding with a different `familyId` moves it.
4. Eligible in a household: owners, and caregivers linked to a Timesheet-enabled member, while household Timesheets are on. Anyone else gets `Not allowed`.
5. Token rotation: call `registerIosPush` with the same binding ID and the new token; `revision` increases. Identical calls are idempotent and renew the 30-day lease, so call on every foreground registration read. Missing token = no call.
6. Serialize and coalesce calls per binding, drop stale results, cancel on scope change, and re-verify the same user UUID, session ID and membership immediately before calling. Never retry under a different session.
7. Keep the last acknowledged binding ID in memory. Before disabling, signing out or switching accounts, attempt one bounded best-effort `revokeIosPush`; never block startup, navigation or sign-out on it. Revocation only works from the session that registered the binding; if it could not be sent (offline sign-out), nothing more is required from the client: the server retires the binding once the session is gone. An opaque pending-revocation ID may be kept only to retry within the same still-valid session.
8. Handle permission loss on resume by revoking and discarding the binding ID.
9. Payload: `{ aps: { alert: { title: "Our Family Calendar", body: "You have a timesheet update." }, sound: "default" }, ofc: { intent: "timesheets", bindingId } }`. A tap opens the authorized timesheet list. If `ofc.bindingId` is not this device's current binding, ignore the tap intent.
10. Phase 1 native clear path: clearing must also forget the stored binding ID (never reuse it after sign-out or account switch) and must not depend on the revoke call succeeding.

## Triggers

Timesheet kinds only: ready, reminder, submitted (owners), correction and approved (assigned caregiver), using the existing version keys. Email claims in `timesheet_notifications` and the app badge are unchanged. Reminder pushes follow the existing email reminder schedule, so a caregiver who turned timesheet emails off gets ready/correction/approved pushes but no reminder push.

## Before signed-device QA

Apply the staged database change, add the secrets, confirm the hosting runtime reaches Apple over HTTP/2 (unverified: no request to Apple was allowed in this phase), verify the signed `aps-environment` per build type, then enable the flag for the authorized QA stage only.
