# iOS push integration and release gates

This supersedes the Phase 1 handoff in `docs/apns-phase-2.md`. Migrations 0104 through 0107 are applied to the shared database. Registration and delivery default off. Do not enable production delivery as part of registration QA.

For the separately gated production endpoint, see [controlled TestFlight QA](ios-push-testflight.md). Migration 0107 is applied. TestFlight delivery requires separate approval.

## Server-only configuration

| Setting | Registration QA | Live delivery |
| --- | --- | --- |
| `IOS_PUSH_REGISTRATION_ENABLED` | Exactly `true` only in an authorized isolated target | Required |
| `IOS_PUSH_REGISTRATION_MODE` | Exactly `qa` | Explicit `live` only after separate approval |
| `IOS_PUSH_QA_USER_IDS` | Comma-separated verified Supabase user UUIDs | Must be unset |
| `IOS_PUSH_ENABLED` | `false` or absent | Requires a separate release decision |
| `APNS_ENVIRONMENT` | `sandbox` for a development-signed Debug app | `production` for App Store and TestFlight |
| `PUSH_TOKEN_ENCRYPTION_KEY` | Independent base64-encoded 32 random bytes | Required |
| `PUSH_TOKEN_HMAC_KEY` | Separate base64-encoded 32 or more random bytes | Required |
| `APNS_TRANSPORT` | Not required | `cloudflare-fetch` on the hosted worker |
| `APNS_TEAM_ID`, `APNS_PRODUCTION_KEY_ID`, `APNS_PRODUCTION_PRIVATE_KEY_P8` | Not required | Apple Team ID, production-only topic key ID and original multiline PEM |

Keep secrets in the server secret manager. Never put them in the WebView, VITE variables, Git, test reports or request logs. Keep storage keys stable while registrations exist. Key changes need an explicit re-encryption or re-enrollment plan.

Both the authenticated preflight and registration check the user ID from verified middleware. In QA mode, only listed users can register. A missing or unsupported mode, missing QA list, empty entry or invalid UUID denies registration. Whitespace around IDs is trimmed. Keep the list server-only and out of logs. Revocation still works for an authenticated owner after removal from the list.

QA mode blocks enqueue, claims and provider requests even if the delivery flag is accidentally enabled. Keep that flag off. The existing delivery path requires explicit live mode, both flags enabled, no QA list and valid provider configuration. Revoke QA devices before any live rollout.

With registration off, the authenticated environment preflight returns null. No token is uploaded or registered. With registration alone, device leases can be renewed or retired, with no enqueue, claims or provider requests. Revocation remains available independently. Clearing native consent does not wait for the server. Registration alone does not require an Apple provider key. The web switch reflects device consent, not a backend acknowledgement.

## Applied migration 0104

The shared database already has `drizzle/migrations/0104_ios_push_phase2.sql`. Do not replay it, edit it or recreate a staged copy. Use a new tracked migration for any subsequent change.

The journal and production ledger match at timestamp `1798235456496` with one entry for SHA-256 `843d5e69ebee89200161abdc0f99b71176fe022de8b1aad15bf155456842b08b`. Both tables, their restrictive policies and nine functions were created in the ledger transaction.

### Applied 0105 and 0106

0105 isolated both storage tables in the unexposed ofc_push_private schema. The nine server RPCs remain public with restricted execution. Permission checks passed after synchronization. Do not replay either migration.

0105 queues every eligible binding for a recipient and claims globally. The sandbox worker requires the separate RPCs in [migration 0106](../drizzle/migrations/0106_0106_ios_push_sandbox.sql). Missing RPCs fail closed. Publishing code does not apply this file.

0106 is recorded once at timestamp `1798302884250` with SHA-256 `daaeb151f39ffb3024400e9a3382fa9ba6e2b84a13d5ee1c868fdf8ef4fdf7f5`. Preserve the doubled journal prefix. Do not rename or replay it.

Run `docs/ios-push-private-check.sql` before and after synchronization. Expect service_role usage, two CRUD tables and 13 executable public RPCs after 0106 (nine before). Require zero rights for anon, authenticated and sandbox_exec including inherited and assumable roles. Check that neither private helper is executable by these roles or service_role. Verify RLS, restrictive policies and rejection of the private Data API profile with HTTP 406 PGRST106. Stop on any drift.

### Controlled sandbox window

Only after separate approval, use OFC APNs Sandbox QA. Check the owner and linked caregiver are confirmed and have no other memberships. The migration pins SHA-256 of the lowercase household, owner and caregiver UUIDs in that order joined with a colon. Replacing these accounts requires review. Never use the previous shared QA users or a personal household.

1. Set server-only `IOS_PUSH_ENABLED=false` throughout. Start with `IOS_PUSH_SANDBOX_QA_ENABLED=false`, `IOS_PUSH_REGISTRATION_MODE=qa`, `APNS_ENVIRONMENT=sandbox`, `IOS_PUSH_QA_USER_IDS=<owner UUID>,<caregiver UUID>` and the existing independent storage keys. Enable registration only for the enrollment window with `IOS_PUSH_REGISTRATION_ENABLED=true`. Publish and check effective settings. Leave provider secrets absent.
2. On a development-signed iPhone, sign in to the intended recipient account, select only the sandbox household and enable Settings → Timesheets → Timesheet notifications. Verify a fresh, single sandbox registration for that user and family. Read only user_id, family_id, environment, binding_id, revision and timestamps from active private device rows. Confirm by controlled opt-in timing. Stop if ambiguous. Record no tokens. Keep this session signed in.
3. Set `IOS_PUSH_QA_HOUSEHOLD_IDS=<household UUID>`, `IOS_PUSH_QA_BINDINGS=<user UUID>:<binding UUID>:<revision>` (comma-separated if multiple approved devices), and `APNS_TRANSPORT=cloudflare-fetch`. Prefer one binding per test. Use Apple Developer → Certificates, Identifiers & Profiles → Keys → + → Apple Push Notifications service → Configure. Select Sandbox and a topic-specific key for `com.ourfamilycalendar.app` only. Register, save the one-time download securely and set server secrets `APNS_TEAM_ID`, `APNS_KEY_ID` and `APNS_PRIVATE_KEY_P8` (original multiline PEM). Never paste into chat or logs.
4. Verify no pending work. With explicit authorization for the send, publish `IOS_PUSH_REGISTRATION_MODE=sandbox_qa` and `IOS_PUSH_SANDBOX_QA_ENABLED=true` together. Registration stays on and `IOS_PUSH_ENABLED=false` remains mandatory. Only matching bindings can renew. Return to registration-only mode and approve again after rotation, sign-in or device changes.
5. For the owner test, background the iPhone. From a separate caregiver browser session submit one synthetic timesheet for a completed QA shift. Verify exactly one sent sandbox row, receipt ID, alert and authorized tap. For caregiver receipt, use a separately enrolled caregiver phone or close the first window, revoke and repeat enrollment on the same phone as caregiver. Approve the submitted sheet from the owner's browser. Normal email logic still runs. Ready, reminder and correction alerts are excluded.
6. Stop after each test. Publish both registration and sandbox switches false, keep live false, revoke via the in-app toggle before sign-out, remove provider secrets and device approvals, verify no active QA bindings or outstanding deliveries. Do not reopen with pending retries.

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

Timesheet kinds only: ready, reminder, submitted (owners), correction and approved (assigned caregiver), using the existing version keys. Email claims in `timesheet_notifications` and the app badge are unchanged.
### Hourly scheduling and email preferences

The most recently ended pay period can generate a ready push for an eligible draft with counted entries even when caregiver email is off. A reminder requires an existing ready or correction email row marked `sent` with a creation time strictly over 24 hours and under 14 days ago. This records email service success, without proving inbox receipt. Missing, suppressed or merely claimed emails cannot trigger a reminder. Push alone never starts a reminder timer.

The scheduler considers reminder push before checking the caregiver's current email preference. Turning off email after a qualifying send stops reminder email but can still leave a reminder push eligible. Delivery requires the current draft or matching correction version, household settings, caregiver access and an opted-in device. Repeat runs use the same version key per binding. The first hourly run after opt-in can include existing drafts and qualifying email history from before enrollment.

### Production deployment and rollback

1. Deploy the reviewed backend with `IOS_PUSH_REGISTRATION_ENABLED`, `IOS_PUSH_ENABLED`, `IOS_PUSH_SANDBOX_QA_ENABLED` and `IOS_PUSH_TESTFLIGHT_QA_ENABLED` all `false`. Verify authenticated preflight returns null, QA bindings are revoked and no outstanding deliveries remain. No migration or native update is needed for this correction.
2. With switches still off, set `IOS_PUSH_REGISTRATION_MODE=live`, `APNS_ENVIRONMENT=production` and `APNS_TRANSPORT=cloudflare-fetch`. Remove `IOS_PUSH_QA_USER_IDS`, `IOS_PUSH_QA_HOUSEHOLD_IDS` and `IOS_PUSH_QA_BINDINGS` entirely, including empty values. Verify the dedicated production credentials above and preserve both storage keys. Generic sandbox credentials cannot substitute for either production secret. Reuse of a configured sandbox key ID or PEM fails closed.
3. Only after separate authorization, publish registration and general delivery true together. Keep both QA switches false. Live scope includes eligible TestFlight and App Store installations. Confirm explicit opt-in, production binding, normal delivery counts and hourly results without logging payloads or tokens.
4. To roll back, publish all four switches false immediately. Verify null preflight, no new claims or sends and inspect outstanding leases and retries before reopening. In-flight requests cannot be recalled. Authenticated revocation remains available.

## Apple and signed-device QA

1. In Apple Developer, Certificates, Identifiers & Profiles, select the existing explicit App ID `com.ourfamilycalendar.app`, enable Push Notifications and save. Preserve Associated Domains and Sign in with Apple. Register the QA iPhone for development. In Xcode, open `ios/App/App.xcodeproj`, select App → Signing & Capabilities and the existing team. Confirm Push Notifications. Refresh automatic signing or regenerate and install the matching development and distribution profiles. Preserve local release version, build and signing edits. Visible alerts do not require the background remote notification mode.
2. For a separately authorized installation, generate native resources with the repository's installed `cap copy ios`. Build Debug for the registered iPhone. Inspect the signed app with `codesign -d --entitlements :- "$APP_PATH"` and the embedded profile with `security cms -D -i "$APP_PATH/embedded.mobileprovision" | plutil -extract Entitlements.aps-environment raw -`. Verify the team, application identifier and matching entitlement. Debug reports sandbox and Release reports production. Stop on any mismatch, including a development-signed Release build.
3. Confirm the updated web code and server are available in the authorized QA environment. The shell loads the live site and the bridge trusts only the HTTPS main frame on ourfamilycalendar.com or www.ourfamilycalendar.com. A local checkout or preview URL alone cannot test this integration. Arrange an isolated, trusted QA route and backend before writing registrations. Do not widen the origin allowlist or point QA at production by default.
4. Start with both flags off. Verify ordinary launch, recovery, login and resume without automatic permission prompts. Then set QA mode and the approved user UUIDs before authorizing registration in the isolated environment. Confirm an unlisted eligible account receives a null preflight and cannot register directly. Keep the provider key absent. Exercise explicit opt-in and denial, Settings permission loss, foreground renewal, two devices, token rotation when available, offline logout, sign-in under a new session, account switching and household removal. Check redacted counts, lease timestamps, revisions and tombstones. Require zero delivery rows and zero provider sends. Test owner, viewer with active caregiver profile, unrelated viewer, editor and private workspace. Private registrations receive no household alerts.
5. Use controlled synthetic tap fixtures to verify warm and cold routing. A matching owner opens Activities → Timesheets. A connected caregiver opens the verified household's timesheet list. Ignore foreign, expired, signed-out, duplicate and malformed intents. Live receipt and cold starts from real APNs require a later explicitly authorized sandbox-only exercise. Keep production disabled.
6. Verify each transport from the deployed worker. The Node transport requires negotiated ALPN `h2`. The explicit server setting `APNS_TRANSPORT=cloudflare-fetch` supports controlled sandbox and TestFlight QA and separately authorized live production. Unknown transports fail closed. There is no automatic fallback. On 2026-12-26, the temporary authenticated production check at `d81d5bbb` confirmed both gates were false. A fixed non-Apple receiver reported HTTP/2 frames for the native fetch POST. The separate Node request failed. Cleanup revision `528ed612` removed the check. Fetch cannot enforce or inspect ALPN directly, and the result is destination-specific. Sandbox acceptance, physical receipt and tap navigation passed for both QA roles. TestFlight 3.1 (7) also passed production endpoint delivery and tap routing for both roles under QA restrictions.
   Use only the separately authorized QA window for the relevant environment. Never use live mode for QA.
