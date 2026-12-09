<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->
- Schedule-builder engine stays UI-free; private drafts never write live events.
- Caregivers share CalendarStoreAdapter screens, read-only authorized household slices and selected-family timesheets; private contacts retain owner-scoped workspace rows, never synthetic households. Why: one UI with isolated data.
- Caregiver day checks use workspace-local end-exclusive boundaries; editors and drags preserve unchanged instants and explicitly resolve changed repeated hours using canonical UTC selections. Why: DST folds must not duplicate dates or shorten shifts.
- Personal Google delivery reuses the existing API, encryption and remote verification with separate durable leased intents/version acknowledgments; personal and household grants cannot overwrite each other. Why: stable per-user ownership, safe retries and no household sync changes.
- Caregiver Google reconnect atomically requeues current shifts with a reconciliation fence; web/native consent uses server-stored single-use attempts and app-held proof, with native callbacks routed by the root listener. Why: disconnected edits and cold-launch returns must not lose work or cross user identities.
- Lock inbound/outbox checks to prevent stale echoes.
- Caregiver setup persists completion; destination deletes precede new saves in the existing queue. Why: resumable setup and safe moves.
- Subdirectories have their own AGENTS.md (src/components for calendar view layout, src/routes for public marketing pages, src/lib for schedule, timesheet and Google sync internals); read them before changing files there.
- calendar_sources.calendar_kind (household_default | custom | legacy_internal) distinguishes the Family calendar, user-created OFC calendars and hidden legacy rows; destinations are validated server-side via assertWritableDestination. Why: never rely on calendar names.
- CalendarAppearanceSettings owns My Calendars/onboarding adds; GoogleCalendarMaintenance owns diagnostics; onboarding saves member invitation intent and finishes before per-member invitation actions, while HouseholdAccess manages invitations later. Why: reuse secure acceptance/email flows without premature sends.
- Native pre-React watchdog recovers startup; painted root handoff cancels it. Hints stay presentation-only. Why: no stuck splash or auth bypass.
- Native signed-out root presentation uses the existing native-shell class; shared toasts apply one native safe-area offset, and native Day clips overflow at the timeline grid. Why: preserve browser layouts and bound scrolling without changing calendar times or native packaging.
- Babysitter access is a profile on top of Viewer (babysitter_access_profiles); RLS helpers can_read_event/can_read_calendar_source enforce it. Why: role enum and non-babysitter behavior stay unchanged.
- Shift sync preserves omitted/off-destination assignments; new shifts use the household calendar ID, and recurring splits inherit the original assignment when an update omits it. Why: edits must not erase historical relationships.
- Shared Add/Edit Event fields and validation use the household Babysitter calendar id; preserve hidden values in state but submit caregiver assignments only to that destination. Why: switching calendars must not erase values or attach a hidden caregiver.
- Shift-days-only caregivers never read recurring masters (can_read_event denies them); getFamilyBundle adds sanitized per-date occurrences from caregiver-occurrences.server.ts and fails closed. Why: masters leaked unauthorized dates.
- Babysitter-profile logins receive only caregiver_shifts summaries (own assigned shifts plus related events from permitted calendars on those days); other modes stay excluded in dispatch.server.ts. Why: only the shift mode respects caregiver limits; fail closed.
- Timesheet emails claim timesheet_notifications (family/kind/version/recipient); ready/reminder use the hourly notify job, others send inline. ReviewEmailShell is used by every timesheet email template and the household invitation. Why: deduped sends and isolated presentation.
- Timesheet availability is decided only by hasFeature("timesheets") in src/lib/features.ts (client) and assertOwner/myCaregiver in timesheets.server.ts (server). Why: one place for a future paid-plan mapping; data is never deleted when off.
- Owner timesheet review lives in Activities (?tab=timesheets&timesheet=id); Family settings keeps only pay-period and notification config. Why: review is a task, settings are configuration.
- Shift assignment and Timesheet eligibility key on family_members.id (assignee_member_id, default_babysitter_member_id, timesheets_enabled); family_user_id on a shift only mirrors limited-view date unlocks. Why: caregivers can be scheduled and paid without a sign-in.
- Owner-managed time cards (timesheets.owner_managed) exist only for Timesheet-enabled caregivers with no household login; Owners edit and approve them directly, no emails. Why: sign-in caregivers keep the certified submit/review flow.
- Timesheet status "closed" (Owner-only closeTimesheet) is read-only history excluded from actionable queries; family_members.timesheet_start_date (NULL = no limit) filters shifts and periods. Why: retire obsolete periods without deleting data.
- Caregiver Timesheet editing requires a successful post-mount sheet refresh and stays gated during refetches; session drafts remain intact. Why: cached Draft status must not briefly expose editing controls after submission or household disablement.
- Caregiver Timesheet session drafts include the paid checkbox, raw paid-hours input and payment note alongside actual times and notes, retaining existing verified user/household scope and save/cancel/sign-out clearing. Why: navigation must preserve unsaved payment edits without treating them as saved or bypassing editability checks.
- Agent integrations (MCP) live in src/lib/mcp/ (read-only, Supabase OAuth, RLS as caller). Why: assistants act as the signed-in user.
- Tours wait until onboarding exits, enter Today once, spotlight real tabs, and store versioned app_tour_states per verified user. Why: avoid setup/navigation races.
- Calendar events load in bounded date windows: views report their range via setVisibleRange, the bundle query is keyed by it, and the server returns overlapping one-offs plus all recurring masters. Why: the app no longer downloads the entire event history on launch.
- Persisted Today-window event cache (src/lib/event-cache.ts): scoped to verified user+household+role, written only when scope unchanged, cleared on sign-out/account switch. Why: instant reopen without leaking events across accounts.
- Onboarding preserves owner checks and stable IDs; continuation is not authorization. ChildcareSetup shares drafts/idempotent claims with Settings and Google linking. Step state initializes from the first status load only; "Go to Calendar" calls requestHeartReveal(). Why: preserve data, stop step-yanks, fire the reveal.
- Onboarding invitation creation uses a household-locked service RPC with persisted completion/intent and invitation member linkage; acceptance binds verified email and preserves existing memberships. Why: retries reuse tokens, roles never derive from editable member types, and caregiver profiles remain distinct from generic Viewers.
- Pending onboarding emails live in owner-only onboarding_member_invites, never ordinary family-member rows; invitation member/household links are database-validated. Step 2 expansion is keyed to existing draft row keys, not persisted identity changes. Why: preserve email privacy, household isolation and unsaved stable members.
- Phone Add/Edit Event sheets are fixed full-screen editors; only [data-event-form-scroll] scrolls. Other phone dialogs use use-modal-viewport. Why: geometry switching caused iOS jumps.
- Timesheet "Already paid" lives in timesheet_entries.paid_hours/paid_note, saved only through the existing entry-save server functions (paidPatch caps at worked hours). Why: payment never alters worked time or permissions.
- Persist sync request IDs. Why: lost replies.
- Account deletion restores bans only through the service-only exact-timestamp conditional RPC (legacy unban retired); personal Google cleanup runs only after delete_account_data commits and is bound to that attempt_id. Why: refusals change nothing and stale results cannot unlock another attempt.
- Babysitter Needed: manager-only event_babysitter_needs; events column deprecated/forced false. Why: hidden from caregivers.
- Guest (anonymous) accounts: gate GUEST_ONBOARDING_ENABLED + GUEST_CAPTCHA_SITE_KEY (server env, off by default); guest status comes only from Auth is_anonymous via src/lib/guest-access.server.ts; restricted server functions use requireVerifiedAccount. Why: server-enforced restrictions without trusting client or profile data.
- Secure My Account: server-issued code/link proves the mailbox (app_metadata, service-only), client updateUser attaches the email on the same UUID, finalize sets ofc_verified_at only when Auth shows that confirmed email; guests = is_anonymous OR ofc_guest without ofc_verified_at. Why: is_anonymous flipping alone never unlocks access.
