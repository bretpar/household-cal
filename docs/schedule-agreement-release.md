# Controlled schedule agreement release

Local preparation only. The production compatibility correction follows `53fca990`. Migration history was compared with `origin/main` at `621024c7` through 0110. Draft 4’s temporary no-op 0112 is excluded. Neither a checkout nor a build enables any household.

0111 creates its tables and functions in the private schema, applies restrictive ACLs and moves only the API objects into public. This avoids public-schema default grants, including the provider’s table SELECT and INSERT grants. Neither migration creates sequences. The service role has SELECT on the four agreement tables and EXECUTE on the eleven external RPCs from 0111 and the two management RPCs from 0112. The two internal helpers remain owner-only. Unexpected object grants or effective access abort the transaction. Investigate provider defaults before retrying. Never edit an applied history row or replay 0111 over an earlier installation.

## Pilot upgrade only

Draft 4 reserves 0112 for its temporary no-op. Its package uses the same management SQL at 0113. Preserve that draft's existing journal and snapshot ancestry. Never copy this numbering into the release branch. Check existing agreement heads before upgrade. The migration retains every log, selects the last completed publication and otherwise selects a publication job or the most recently updated proposal per month. Verify January against the applied run completion times before and after upgrade. The latest log timestamp breaks ties or substitutes for missing completion times, followed by agreement ID. Both published logs and runs remain intact. No calendar or timesheet rows are rewritten. It retires other action cards and stops on conflicting unfinished publication jobs. An existing single eligible manager of open agreements retains responsibility. Check household settings after upgrade.

The management migration creates RPCs in the private schema, removes public execution there, then moves them to the API schema with their ACLs intact and grants execution to the service role. Unexpected grants or effective access abort the transaction. Leave provider defaults and prior migrations unchanged.

The hosted privilege check permits inherited global reads from `pg_read_all_data` for `supabase_etl_admin` and `supabase_read_only_user`. It permits `supabase_storage_admin`, `supabase_realtime_admin` and the API authenticator to switch to `service_role`. The production storage path goes through the authenticator and the realtime path is direct. Both checks use transitive SET membership while retaining the original principal. They reject execution under the infrastructure roles themselves. Applications cannot acquire either path through these accounts. The check rejects direct grants to infrastructure roles, unexpected writes and missing service permissions. On failure, inspect the reported principal and target before retrying. Never change managed memberships to make the migration pass.

## Deployment order after authorization

1. Before a production rollout, validate the revised 0111 and unchanged 0112 together on an isolated 0110 restore with matching defaults, memberships and the intended migration operator. Confirm no unrelated grant changes and test denied client access. Fetch main again before integration. Require `git merge-base --is-ancestor origin/main HEAD` or reconcile newer changes on the feature branch and repeat affected checks. If another migration has taken 0111 or 0112, stop and resequence the SQL, journal, snapshot, tests and hashes together. Keep `VITE_SCHEDULE_AGREEMENTS` unset in every automatic build. Arrange a release window with an identified previous web/server artifact and a verified database restore point.
2. Check the target's actual migration history against the repository through 0110. The expected last Drizzle entry is `created_at=1798433076059`, SHA-256 `e853bd5e5b0763f5e4cd9a6e75037e89f7742a0d75d3f2639571ddc87c4b8c40`. Stop on gaps, unexpected history, existing agreement objects, or an untracked earlier installation. Confirm the protected publish function, Timesheet reconciliation, Google outbox triggers and the private Timesheet preference functions are present. Verify recent successful authenticated scheduler calls and transactional email configuration without printing secrets.
3. Integrate the reviewed revision through the normal protected branch process. Apply `0111_schedule_agreements.sql` followed by `0112_schedule_management.sql` with the tracked Drizzle runner. Verify both entries. The first is `1798556400000`, SHA-256 `92851986490a4e89b512d91b8e0f399e6f3e23b7a13c1d02e30f43bba3c4ffe0`. The second is `1798740000000`, SHA-256 `8df82c7bddbc4baa44ae5f7f5e1013767227fa94e4b4e4ec365814ff3e11cc91`. Never run a separate pending copy or insert a history marker manually. Wait for the Data API schema cache to recognize the new RPCs. Confirm the ledger, zero allowlist rows, service-only access and no unexpected grants. Stop on any mismatch.
4. Deploy matching client and server with the build switch unset. Verify ordinary Timesheets navigation, existing links, preferences, direct owner publishing controls and the absence of agreement cards, badges and review actions. Check disabled server denials. Use a controlled fixture for any write checks. No real calendars need to change for this smoke check.
5. Before any iOS exposure, confirm App Review coverage for the new workflow. The existing Capacitor shell loads the hosted site, so a web release also reaches installed shells. There is no separate iOS switch. See the iOS section below.
6. With the allowlist still empty, build and deploy both web and server with `VITE_SCHEDULE_AGREEMENTS=true` (exact lowercase value). Changing a runtime variable alone cannot change an existing bundle. Check an unlisted owner and caregiver still see their original workflows. Verify the hourly job and notice template are available.
7. Only with explicit pilot approval, verify the full household UUID and owner/caregiver memberships. As the authorized migration operator, bind `$1` to that UUID. Add exactly one row and confirm the returned ID. Client and service roles cannot grant access.

```sql
INSERT INTO public.schedule_agreement_households (family_id)
VALUES ($1::uuid) RETURNING family_id;
```

8. Refresh both sessions. Check an unrelated household remains excluded, including for a caregiver linked to both. In the approved test household, verify the owner offer, private feedback, final unchanged approval, exactly one publication run, final mail and cleared indicators. Check Google delivery and Timesheet reconciliation separately. Confirm regular Timesheet notifications continue. Observe a successful scheduled recovery pass before widening access.

## Recovery and monitoring

The existing authenticated `timesheet-notifications` job calls `POST /api/public/timesheets/notify` at minute 7 each hour in the checked scheduler definition. Verify the deployed schedule. The job drains due publications, reconciles Timesheets, runs existing notifications and drains schedule mail. No additional public worker is needed. A successful HTTP response alone does not establish queue health. Check worker errors and the following aggregate results as a privileged operator.

```sql
SELECT status, count(*), min(available_at) AS oldest_due
FROM public.schedule_agreement_publications
WHERE family_id = $1::uuid AND status <> 'published' GROUP BY status;

SELECT kind, outcome, count(*), max(attempts), min(available_at) AS oldest_due
FROM schedule_private.notices
WHERE family_id = $1::uuid AND active GROUP BY kind, outcome;
```

An interrupted acceptance remains agreed. A publication lease expires after two minutes. Failed work becomes eligible after five minutes. Processing occurs on the next scheduled pass, up to 20 jobs per pass. Check permissions, versions, conflicts and protected hours before a Schedule Manager retry on the same version. A stale plan requires a fresh review. Never reset approval records or replay direct publishing to recover an agreement.

Email claims use a five-minute lease, a stable provider key per notice, a limit of five attempts and a 24-hour window. Check provider outcomes separately. Honor opt-outs and suppressions. Do not replay obsolete versions manually.

## Rollback

1. Remove the target household with the privileged, parameterized statement below. Confirm exactly one returned row. Repeat only for individually authorized pilot households if stopping a wider rollout.

```sql
DELETE FROM public.schedule_agreement_households
WHERE family_id = $1::uuid RETURNING family_id;
```

2. Refresh active sessions and verify denied reads and responses, hidden actions, no new claims and normal Timesheet navigation. Allow an already committing transaction to settle and inspect its durable status. Mail already handed to the provider cannot be recalled. Completed calendar writes and resulting sync or Timesheet work remain valid.
3. For a global rollback, redeploy matched bundles with the build capability unset or restore the previous compatible web/server artifact. Preserve the additive migration, history, drafts, approvals, notices and journal. A pre-commit migration failure rolls back with its history entry. Never drop the schema or automatically reverse confirmed shifts.
4. Keep the household paused until outstanding work has been reviewed. Re-enabling can resume previously agreed jobs and eligible notices. Verify the final version, approvals, protected calendar state and delivery history before authorizing resumption.

## iOS

No native dependency, entitlement, Capacitor configuration or iOS source changed. The hosted workflow requires no new binary for technical delivery. The source comparison cannot establish what Apple previously reviewed. [Apple App Review Guidelines](https://developer.apple.com/app-store/review/guidelines/) §§2.3.1 and 2.5.2 cover disclosure, reviewer access and downloaded functionality. If this workflow was not covered, submit an updated version with review notes and reviewer-accessible test data before exposing it in the App Store app. Verify installed-shell navigation, email links and safe areas on a physical iPhone.
