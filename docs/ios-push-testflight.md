# Controlled TestFlight push QA

This is a preparation checklist. Approval to apply SQL, deploy, upload, create credentials or send an alert is separate. Keep the existing sandbox credentials separate. Never copy tokens, signing keys or provider JWTs into chat, client builds, screenshots or logs.

## Release gate

- Use team Parker Med LLC, explicit app ID `com.ourfamilycalendar.app` and the existing Push Notifications capability. Confirm version 3.1 and build 7 are available in App Store Connect before distribution. The local Release archive is development-signed. Do not install this archive directly. The native bridge selects production for Release and sandbox for Debug.
- Refresh the App Store Connect distribution profile for the explicit app ID after enabling Push Notifications. In Xcode Organizer, use the local export option for App Store Connect distribution with the correct Apple Distribution signing identity. Keep the build number unchanged. Stop before upload. If automatic signing cannot refresh the profile, have the team Admin generate and install an updated App Store Connect profile for that ID and distribution certificate.
- Verify the distribution-signed export locally. Unzip the IPA in a private temporary directory and set `APP` to its Payload app. Run the checks below. Verify both entitlements belong to the same team and explicit application ID, both APNs values are production, debugging is disabled and the distribution profile is unexpired and supports beta testing. A signed development archive alone cannot satisfy this check. See [Apple’s APS environment entitlement](https://developer.apple.com/documentation/bundleresources/entitlements/aps-environment).

```sh
codesign --verify --deep --strict "$APP"
for key in application-identifier aps-environment get-task-allow; do
  codesign -d --entitlements :- "$APP" 2>/dev/null | plutil -extract "$key" raw -o - -
  security cms -D -i "$APP/embedded.mobileprovision" | plutil -extract "Entitlements.$key" raw -o - -
done
security cms -D -i "$APP/embedded.mobileprovision" | plutil -extract Entitlements.beta-reports-active raw -o - -
security cms -D -i "$APP/embedded.mobileprovision" | plutil -extract ExpirationDate raw -o - -
```

## Backend gate

1. Confirm all four switches below are false, no active QA devices or outstanding deliveries exist, the shared database has a recoverable backup and 0106 and 0107 are each recorded once. Use [private permission checks](ios-push-private-check.sql) before and after synchronization.
2. Lovable applied [migration 0107](../drizzle/migrations/0107_ios_push_testflight.sql) once at ledger timestamp `1798344740618`. Do not replay it. SHA-256 is `9de4591d8fc8bcb1d07e6836e73a54f516461b1753cc8cda4cfb7ed11f7f5ed4`. Verify the ledger and private helper definition. The 13 public RPCs, generated signatures, RLS and schema exposure must remain unchanged. Stop on any elevated grants to sandbox_exec, anon or authenticated.
3. The existing RPC names ending in sandbox and the sandbox_qa outbox bit identify the isolated QA path for both environments. Controlled production QA delivery requires an explicit testflight_qa policy and production binding. Legacy 0106 policies without environment or mode remain sandbox-only. Inspect the joined device environment, binding ID and revision to classify an alert. Live claims must exclude all QA rows.
4. After separate approval, deploy with all switches off. Confirm registration preflight returns null. Only after production signing passes and upload is authorized, install the exact build via internal TestFlight on a designated device. Confirm build and tester identity manually. App Store and TestFlight use the same production APNs environment and topic. APNs cannot attest the installation channel. Never approve a binding based solely on its environment.

Initial server-only switches

```dotenv
IOS_PUSH_ENABLED=false
IOS_PUSH_SANDBOX_QA_ENABLED=false
IOS_PUSH_TESTFLIGHT_QA_ENABLED=false
IOS_PUSH_REGISTRATION_ENABLED=false
```

## Production provider key

After separate authorization, an Account Holder or Admin selects Parker Med LLC in [Apple Developer](https://developer.apple.com/account/resources/authkeys/list). Under Certificates, Identifiers & Profiles → Keys, click +, give the new key a distinct name, select Apple Push Notifications service and click Configure. Choose **Production** and **Topic Specific**, add only **com.ourfamilycalendar.app**, save, review and register. Stop if the portal offers a broader scope only. Download the .p8 once into protected storage outside source control. Verify the team, key ID, active status, environment and sole topic. Keep the sandbox key intact. See [Apple’s key creation guide](https://developer.apple.com/help/account/keys/create-a-private-key) and [APNs key scopes](https://developer.apple.com/news/?id=wy4tb0uo).

Use the existing verified APNS_TEAM_ID. Store the new identifier in APNS_PRODUCTION_KEY_ID and original multiline PEM in APNS_PRODUCTION_PRIVATE_KEY_P8. The server uses these for TestFlight delivery and [authorized live production](ios-push-phase2.md#production-deployment-and-rollback) and rejects reuse of configured sandbox credentials. The key file alone cannot prove its Apple-side restrictions. No provider credentials are needed for enrollment.

## Per-device sequence after authorization

1. Keep IOS_PUSH_ENABLED and IOS_PUSH_SANDBOX_QA_ENABLED explicitly false throughout. Preserve the independent storage encryption and HMAC keys. Use APNS_ENVIRONMENT=production and APNS_TRANSPORT=cloudflare-fetch. Set IOS_PUSH_QA_HOUSEHOLD_IDS to the single isolated OFC APNs Sandbox QA household UUID and IOS_PUSH_QA_USER_IDS to its existing owner UUID then caregiver UUID, comma-separated. The server pins this tuple. Verify both accounts have only this membership and that the verified caregiver is active, linked and Timesheets-enabled.
2. For enrollment set IOS_PUSH_REGISTRATION_MODE=testflight_enroll, IOS_PUSH_REGISTRATION_ENABLED=true and IOS_PUSH_TESTFLIGHT_QA_ENABLED=false. Clear previous device approvals. Confirm only the two QA accounts return production on preflight. Verify an unlisted test account returns null. No enqueue or claims are possible in this mode.
3. Sign into the intended QA account in the confirmed TestFlight build. Select the isolated household. Enable Settings → Timesheets → Timesheet notifications. Verify exactly one new trusted, eligible production binding for the expected user, family and topic at that time. Check renewal and record only binding ID and revision securely. Stop on ambiguity. Never reuse sandbox approvals.
4. Only for a separately approved delivery window, set IOS_PUSH_QA_BINDINGS to the single approved user UUID, binding UUID and decimal revision joined by colons. Set IOS_PUSH_REGISTRATION_MODE=testflight_qa and IOS_PUSH_TESTFLIGHT_QA_ENABLED=true together. Registration stays on for identical renewals only. Confirm the unlisted account is denied and the queue empty. Stage all four switches off before sending.
5. Use only a synthetic timesheet submission for the owner or approval for the linked caregiver. The regular flow can email and retry transient errors up to three total provider attempts. For a one-attempt authorization, first restore the reviewed temporary one-attempt and email-suppression guard for that exact sheet and binding. Verify APNs HTTP 200, one alert, correct account and tap destination, and no duplicates. Stop on any ambiguous result.
6. Immediately publish the disabled switches after each test even if it fails. Verify preflight returns null. Revoke via Timesheet notifications while still signed in. Confirm token removal, zero active bindings and zero pending or sending rows. Remove stale binding approvals and unused credentials. Repeat enrollment and approval for each new device, rotated binding or account switch.
