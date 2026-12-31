# Schedule Agreement alerts and remote review badges

Local implementation on the December 30 source baseline 7c1212c7. The new server switch defaults off. No cron job, credentials, production migration or change to existing Timesheet delivery is installed by this source package.

## Delivery contract

- Schedule review and schedule published Push choices are per person and household, initially off and separate from email. The current agreement notice determines the recipient. Proposals and revisions go to outstanding caregivers, change requests to the current Schedule Manager, and publication to current participants only after the publication record succeeds. Existing notices predating consent or device registration are excluded. Lock-screen text omits names, household data and shift details.
- The app resolves an opaque notice UUID using the verified account, trusted session, authorized households and current inbox before opening the existing review link. The destination rechecks access. Neither URLs nor role or household IDs from APNs control navigation.
- Each eligible iPhone has its own badge setting. The server sums distinct submitted owner reviews, eligible caregiver corrections and ended drafts, and current Schedule Agreement actions across that account's authorized households. Publications add no actions. Alert and email choices do not affect the aggregate. The payload contains only `aps.badge`, including zero. iOS applies it without launching JavaScript. A foreground event, app open and resume reconcile against the same account aggregate.
- State changes request dispatch immediately after the database operation. The existing encrypted device bindings, outbox, leases, retry rules and transport are reused. The minute recovery pass also finds missed commits, time-based changes and expiring leases. The five-minute alert window limits late reminders. A badge generation replaces queued older counts. An active transport holds subsequent counts until a fresh read after completion. The last eligibility check verifies the live session, binding revision, preferences, current notice or absolute count, and lease. Provider errors never undo an agreement or Timesheet operation.
- Alert payloads carry no count. Badge updates share a collapse ID and have APNs expiration zero to avoid storing obsolete counts offline. APNs acceptance cannot guarantee delivery or ordering on the device. iOS can apply a badge with no app code running, so an already accepted packet cannot be recalled or sequence-checked by the web bridge. An offline device may need the next change or app resume. Permission and local preference changes must reach the server through device sync.

## Release steps requiring separate authorization

1. Confirm the installed ledger through 0113. Use the normal tracked migration process to promote `drizzle/unapplied/0114_schedule_push.sql` after it. Verify private table access is denied and the six new public RPCs are executable only by the service role among application roles. No tokens or notification preferences need backfilling.
2. Deploy the matching hosted server functions, scheduler route and web bundle with `IOS_REVIEW_PUSH_ENABLED` unset. Preserve existing registration, APNs environment, signing, scheduler and Timesheet switches. This path requires enabled Schedule Agreements, valid live APNs configuration and the additional server-only switch. Existing controlled Timesheet QA modes cannot authorize these new sends.
3. Build and sign a new iPhone binary including NativePush.swift, with a new build number, existing push entitlement, topic and production host restrictions. No background execution entitlement is needed. Installed 3.1 clients retain Timesheet routing and foreground reconciliation. They do not advertise the new routing and badge permission contract and receive neither new schedule alerts nor remote counts. Mention schedule alerts, the two preferences, badge-only delivery and authenticated review links in App Review notes. Supply review accounts with an actionable schedule.
4. After approval for delivery, install one minute recovery job using the existing scheduler secret and enable `IOS_REVIEW_PUSH_ENABLED=true` on the hosted server only. The switch alone cannot activate delivery. The server-only IOS_REVIEW_PUSH_QA_USER_IDS must contain one or two distinct authorized QA account UUIDs separated by a comma without spaces. Missing, malformed, duplicate or larger lists disable both new channels. All eligible devices on those accounts are in scope, including badge-enabled devices with alerts off. There is no general rollout mode. The service filters enqueueing, recovery and leased deliveries by recipient. Keep both settings absent until explicitly authorized. Leave the hourly job unchanged. Check scheduler_runs for review-push, provider outcomes and device behavior without logging credentials, tokens or payload identifiers.

```sql
SELECT cron.schedule('review-push', '* * * * *', $job$
  SELECT net.http_post(
    url := 'https://ourfamilycalendar.com/api/public/timesheets/notify?mode=review-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || (SELECT token FROM public.scheduler_credentials WHERE name='scheduler')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  );
$job$);
```

Rollback by unsetting both review settings on every worker and unscheduling only `review-push`. Retain migration 0114, the existing Timesheet switches and the hourly job. Let leased work and the alert freshness window expire before reactivation. Already accepted APNs requests cannot be withdrawn.

## Physical iPhone acceptance checklist

Use authorized QA accounts, a signed build and two devices. Record the build, hosted revision, observed badge, delivery time and destination. No production send is part of local verification.

- With the recipient backgrounded and then terminated, send a proposal, request changes, revise, and accept. Verify one appropriate alert per opted-in recipient per version, correct cold and warm tap navigation, no publication alert on failure, and one on successful retry.
- Combine pending actions in two households with a submitted Timesheet, an ended draft and a correction. Resolve on the other device, withdraw and supersede rapidly. Confirm absolute counts on both icons including zero without opening either app. Verify no badge-only sound or banner.
- Test alerts off with badges on, badges off with alerts on, local opt-out, iOS denial and re-enable, and independent email settings. Confirm no new badge permission prompt at launch.
- Test reconnect after being offline, resume during a state change, stale taps after manager transfer, access removal, sign-out and account switch. Verify no wrong-account navigation, stale count restoration or repeated alerts. Confirm legacy 3.1 still opens Timesheets and reconciles on resume.
