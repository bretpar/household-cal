# iOS push integration and release gates

This supersedes the Phase 1 handoff in `docs/apns-phase-2.md`. Migration 0104 is applied to the shared database. Registration and delivery default off. Do not enable production delivery as part of registration QA.

## Server-only configuration

| Setting | Registration QA | Live delivery |
| --- | --- | --- |
| `IOS_PUSH_REGISTRATION_ENABLED` | Exactly `true` only in an authorized isolated target | Required |
| `IOS_PUSH_REGISTRATION_MODE` | Exactly `qa` | Explicit `live` only after separate approval |
| `IOS_PUSH_QA_USER_IDS` | Comma-separated verified Supabase user UUIDs | Must be unset |
| `IOS_PUSH_ENABLED` | `false` or absent | Requires a separate release decision |
| `APNS_ENVIRONMENT` | `sandbox` for a development-signed Debug app | Must match signing and device environment |
| `PUSH_TOKEN_ENCRYPTION_KEY` | Independent base64-encoded 32 random bytes | Required |
| `PUSH_TOKEN_HMAC_KEY` | Separate base64-encoded 32 or more random bytes | Required |
| `APNS_TEAM_ID`, `APNS_KEY_ID`, `APNS_PRIVATE_KEY_P8` | Leave unset | Apple Team ID, Key ID and original multiline PEM |

Keep secrets in the server secret manager. Never put them in the WebView, VITE variables, Git, test reports or request logs. Keep storage keys stable while registrations exist. Key changes need an explicit re-encryption or re-enrollment plan.

Both the authenticated preflight and registration check the user ID from verified middleware. In QA mode, only listed users can register. A missing or unsupported mode, missing QA list, empty entry or invalid UUID denies registration. Whitespace around IDs is trimmed. Keep the list server-only and out of logs. Revocation still works for an authenticated owner after removal from the list.

QA mode blocks enqueue, claims and provider requests even if the delivery flag is accidentally enabled. Keep that flag off. The existing delivery path requires explicit live mode, both flags enabled, no QA list and valid provider configuration. Revoke QA devices before changing modes.

With registration off, the authenticated environment preflight returns null. No token is uploaded or registered. With registration alone, device leases can be renewed or retired, with no enqueue, claims or provider requests. Revocation remains available independently. Clearing native consent does not wait for the server. Registration alone does not require an Apple provider key. The web switch reflects device consent, not a backend acknowledgement.

## Applied migration 0104

The shared database already has `drizzle/migrations/0104_ios_push_phase2.sql`. Do not replay it, edit it or recreate a staged copy. Use a new tracked migration for any subsequent change.

The journal and production ledger match at timestamp `1798235456496` with one entry for SHA-256 `843d5e69ebee89200161abdc0f99b71176fe022de8b1aad15bf155456842b08b`. Both tables, their restrictive policies and nine functions were created in the ledger transaction.

### Privilege hold before registration QA

Keep `IOS_PUSH_REGISTRATION_ENABLED=false` and `IOS_PUSH_ENABLED=false`. No 0105 permission migration has been applied. Lovable’s tracked migration workflow forbids naming its reserved `sandbox_exec` role, including in a table-specific revocation. The two platform default grants remain effective. No automatic re-grant check was possible.

- `sandbox_exec` has direct SELECT and INSERT on both tables and bypasses RLS. Neither table has additional column grants. The role has no push RPC execution rights.
- `anon` and `authenticated` have no effective table, column or push function access. `service_role` retains schema usage, both tables’ CRUD rights and execution rights on all nine functions.

### Proposed 0105 (unapplied)

Lovable's stated tracked migration rules permit custom schemas. Approval for backward-incompatible migrations is checked at submission. The private schema is absent today. Current default grants are schema-specific and the catalog shows no trigger extending them to custom schemas. Future platform provisioning remains unverified.

A schema move retains the original ACLs. The candidate instead locks both tables, fails on any row (including tombstones), recreates only these two tables in `ofc_push_private` and rejects unexpected direct grants. It preserves the helper's public argument as a standalone composite without storage. All nine public functions keep their signatures. The server uses the public RPCs and needs no private Data API client.

1. Keep both gates off. Before a separately authorized application, confirm a recoverable backup, the unchanged 0104 ledger and functions, empty tables, no new dependencies, no conflicting schema or journal number, and unchanged role memberships and defaults. Stop on drift.
2. Submit only `drizzle/unapplied/0105_ios_push_private.sql` through Lovable's tracked workflow. SHA-256 is `6fcb3dc32e1e643928b5197d73999d96c12649c0157c088c017c57a207024197`. Review the two restricted table drops and helper replacement. Let Lovable manage one transaction, journal, snapshot and type regeneration. If refused, stop. Never run this through the SQL console or change role defaults.
3. Verify exactly one matching ledger and journal entry, compare the tracked SQL with the candidate, then remove the staged copy. Check regenerated types against the prepared public composite and RPCs. Require no public storage relations, both private tables empty with RLS and restrictive policies, and nine security-definer functions with pinned search paths.
4. Run `docs/ios-push-private-check.sql` separately as a read-only catalog check. Require four rows. Only service_role should have usage, two readable and writable tables, CRUD on both and nine RPCs. All other results must be false or zero. Confirm the Data API still rejects `Accept-Profile: ofc_push_private` on GET /rest/v1/ with HTTP 406 PGRST106 and exposes only public and graphql_public.
5. Repeat step 4 after normal Lovable synchronization and reprovisioning. Any missing evidence, restored access or new exposure keeps activation on HOLD. Registration QA requires a separate decision. Keep delivery disabled.

## Server functions (`src/lib/ios-push.functions.ts`)

- `iosPushRegistrationEnvironment() -> "sandbox" | "production" | null` uses the same verified-account middleware.
- `registerIosPush({ bindingId, environment, token, familyId }) -> { bindingId, revision }`
- `revokeIosPush({ bindingId }) -> { ok: true }` (works even while delivery is off)

A conflicting token claim from another account aborts the transaction. The original binding, token, revision, eligibility and pending deliveries stay intact. There is no cross-account transfer or quarantine path.

Unknown fields are rejected. Errors are generic messages: `Invalid request`, `Not allowed`, `Please sign in again`, `This device registration can't be used` (conflict: never retry with the same binding ID), `Try again later` (retryable; also returned while push is off or the hourly registration cap is reached).

## Integrated client contract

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

## Apple and signed-device QA

1. In Apple Developer, Certificates, Identifiers & Profiles, select the existing explicit App ID `com.ourfamilycalendar.app`, enable Push Notifications and save. Preserve Associated Domains and Sign in with Apple. Register the QA iPhone for development. In Xcode, open `ios/App/App.xcodeproj`, select App → Signing & Capabilities and the existing team. Confirm Push Notifications. Refresh automatic signing or regenerate and install the matching development and distribution profiles. Preserve local release version, build and signing edits. Visible alerts do not require the background remote notification mode.
2. For a separately authorized installation, generate native resources with the repository's installed `cap copy ios`. Build Debug for the registered iPhone. Inspect the signed app with `codesign -d --entitlements :- "$APP_PATH"` and the embedded profile with `security cms -D -i "$APP_PATH/embedded.mobileprovision" | plutil -extract Entitlements.aps-environment raw -`. Verify the team, application identifier and matching entitlement. Debug reports sandbox and Release reports production. Stop on any mismatch, including a development-signed Release build.
3. Confirm the updated web code and server are available in the authorized QA environment. The shell loads the live site and the bridge trusts only the HTTPS main frame on ourfamilycalendar.com or www.ourfamilycalendar.com. A local checkout or preview URL alone cannot test this integration. Arrange an isolated, trusted QA route and backend before writing registrations. Do not widen the origin allowlist or point QA at production by default.
4. Start with both flags off. Verify ordinary launch, recovery, login and resume without automatic permission prompts. Then set QA mode and the approved user UUIDs before authorizing registration in the isolated environment. Confirm an unlisted eligible account receives a null preflight and cannot register directly. Keep the provider key absent. Exercise explicit opt-in and denial, Settings permission loss, foreground renewal, two devices, token rotation when available, offline logout, sign-in under a new session, account switching and household removal. Check redacted counts, lease timestamps, revisions and tombstones. Require zero delivery rows and zero provider sends. Test owner, viewer with active caregiver profile, unrelated viewer, editor and private workspace. Private registrations receive no household alerts.
5. Use controlled synthetic tap fixtures to verify warm and cold routing. A matching owner opens Activities → Timesheets. A connected caregiver opens the verified household's timesheet list. Ignore foreign, expired, signed-out, duplicate and malformed intents. Live receipt and cold starts from real APNs require a later explicitly authorized sandbox-only exercise. Keep production disabled.
6. Verify each transport from the deployed worker. The default Node transport requires negotiated ALPN `h2`. The explicit server setting `APNS_TRANSPORT=cloudflare-fetch` is sandbox-only. Unknown transports fail closed. There is no automatic fallback. On 2026-12-26, the temporary authenticated production check at `d81d5bbb` confirmed both gates were false. A fixed non-Apple receiver reported HTTP/2 frames for the native fetch POST. The separate Node request failed. Cleanup revision `528ed612` removed the check. Fetch cannot enforce or inspect ALPN directly, and the result is destination-specific. Apple acceptance remains untested.
   Keep both flags off. This adapter does not authorize sandbox sends. Registration-only `qa` continues to reject delivery. Before any provider test, separately review and implement a dedicated delivery gate binding the exact QA household, isolated users and approved sandbox device bindings at enqueue and dispatch. Do not use unrestricted live mode for this test.
7. For a later authorized sandbox provider exercise only, use Apple Developer → Keys to create or select an APNs key scoped to the correct environment and topic. Store the single-download .p8 privately with its Key ID and Team ID. Never reuse a sandbox registration for production. Require signed-device QA, runtime verification and separate explicit release approval before enabling production delivery. Re-disable registration after QA, revoke disposable registrations and check that queued work remains empty.
