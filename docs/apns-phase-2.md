# Lovable prompt for Phase 2

Implement authenticated iOS APNs registration and timesheet alerts in Our Family Calendar. Use Supabase Postgres and the existing TanStack server functions and scheduled worker infrastructure. Keep delivery disabled by default. Preserve email claims, local badges, auth, recovery, navigation and browser behavior. Do not publish, send live pushes, or change Apple settings.

## Client handoff

Use src/lib/native-push.ts. Only in the production iOS WebView, after verified membership and explicit consent, call readPushRegistration(scope, getVerifiedMembership) after sync, on ofc-push-changed and after enabling. Registration can arrive later or rotate without another login. Listen before the initial pull. Missing token is a no-op. Serialize and coalesce updates per binding, discard stale results, and cancel on scope changes. Capture the authenticated session before reading and require the same UUID, session ID and membership object immediately before sending. Never retry under another session. Keep tokens out of logs, URLs, storage, analytics and client caches. Do not gate startup, navigation or sign-out on push requests.

Implement these POST server functions with the existing attachSupabaseAuth, deletingAccountGuard, trustedSessionGuard and requireVerifiedAccount checks. Use the signed Supabase JWT for user and session IDs. Reject unknown fields, expired/revoked sessions, anonymous users, invalid scope and unsupported environments. Rate-limit by user/session. Never accept a client user ID, recipient, topic or routing URL.

* registerIosPush({bindingId, environment, token, familyId}) returns {bindingId, revision}. bindingId is a lowercase UUID generated per device opt-in. environment is sandbox or production. token is variable-length lowercase hex, nonempty, even length, at most 2048 characters. familyId is a UUID for an authorized current household or null for a verified private caregiver workspace. Resolve household membership and timesheet eligibility on the server. Never send the synthetic caregiver scope as a UUID. Do not infer recipient access across connected households. Suppress delivery outside the verified scope.
* revokeIosPush({bindingId}) returns {ok:true} idempotently, scoped to caller and session. Keep the last acknowledged binding ID in memory. Revoke before explicit disable, sign-out or switching with a bounded best-effort call. Also handle permission loss on resume. Extend the native clear path in Phase 2 to retain an opaque pending revocation identifier for offline retry if needed. Server-side session revocation, expiry and deletion must work independently of client cleanup. Never reuse a revoked binding. Force a fresh opt-in if stale.
* Return generic unauthenticated, forbidden, validation, conflict or retryable errors without token data. A conflict must not move another user's binding. For a new binding claiming a token already associated with another account, quarantine the old destination and require device possession proof before activating the replacement. Treat binding IDs as public routing hints.

## Storage and lifecycle

Create private ios_push_devices with binding_id uuid primary key, user_id uuid referencing auth.users on delete cascade, session_id uuid, family_id uuid nullable, environment, topic fixed to com.ourfamilycalendar.app, token_ciphertext, token_hmac, revision bigint, registered_at, last_seen_at, revoked_at and last_error_code. Use timestamptz, encryption with a dedicated server secret, and a separate keyed digest for lookup. Enable RLS and revoke all direct client access, including RPCs that mutate delivery state. Only the trusted server may read or write. Unique active index on (topic, environment, token_hmac). Allow many bindings per user. Atomically lock binding and token on upsert, refresh identical requests, increment revision on rotation and invalidate the previous token. Protect against delayed registrations after revoke with tombstones and ordered updates. No sensitive request logging.

Recheck live Auth session, account status, verified membership, assigned member, feature, current event state and preferences at enqueue and send. Disable on session loss, access loss, deletion, opt-out or expired lease. Renew on foreground, expire after 30 days without refresh. Delete ciphertext on revocation. Offline logout cannot recall queued notifications, so use generic text and short expiry.

## Delivery

Reuse eligibility, kind and version_key from src/lib/timesheet-notify.server.ts for ready, reminder, submitted, correction and approved. Resolve recipients by authorized user UUID, never by email alone. Keep push claims separate from timesheet_notifications. Create a private outbox unique on (family_id, kind, version_key, recipient_user_id, binding_id), with revision, status, attempt count, next attempt, lease expiry, APNs ID and sanitized error. Use atomic leased claims and bounded retries. Recheck binding ownership and revision before sending or applying failures. Never allow a stale failure to disable a newer token.

Use server-only APNS_TEAM_ID, APNS_KEY_ID, APNS_PRIVATE_KEY_P8, APNS_ENVIRONMENT, PUSH_TOKEN_ENCRYPTION_KEY, PUSH_TOKEN_HMAC_KEY and IOS_PUSH_ENABLED=false. Verify the worker supports HTTP/2. Use Apple ES256 provider JWTs, cache for 30 minutes and refresh before expiry. POST /3/device/{token} to api.sandbox.push.apple.com or api.push.apple.com over TLS matching the verified signing environment. Fail closed on environment mismatch. Phase 1 reports Debug as sandbox and Release as production. Verify the signed aps-environment before enabling either, including development-signed Release builds. Set apns-topic com.ourfamilycalendar.app, apns-push-type alert, apns-priority 10 and apns-expiration to now plus 300 seconds.

Send exactly this shape, substituting the recipient device's binding UUID.

```json
{"aps":{"alert":{"title":"Our Family Calendar","body":"You have a timesheet update."},"sound":"default"},"ofc":{"intent":"timesheets","bindingId":"<binding UUID>"}}
```

No badge override, raw URLs, calendar details, names, pay, record IDs or auth data. Taps open the authorized list only. Treat 200 as accepted, not delivered. Retire matching invalid tokens on 410 after checking invalidation time against registration, quarantine BadDeviceToken and DeviceTokenNotForTopic, investigate configuration errors, retry 429 and transient 5xx with jitter and backoff within expiry. Never fall back to another environment.

Test with mocked APNs and disposable isolated fixtures only. Cover denied/guest/revoked access, cross-account conflicts, duplicate requests, rotation, two devices, offline logout, stale failures, expired claims, retries and unchanged email and badge behavior. Report migrations and secrets required separately. No live writes or deployment.
