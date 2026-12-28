- [x] Timesheets dashboard redesign
- [x] Typography/spacing polish
- [x] iPhone bottom-nav spacing
- [x] Retained caregiver actual dates in ordering, week groups and badges
- [x] Stable, scope-safe prepared PDF sharing directly from a tap
- [x] Consistent caregiver confirmation statuses in UI, PDF and email
- [x] Shared babysitter summary, compact period navigation and shift presentation
- [x] Household authorized PDF download/share and existing submission inside summary
- [x] Narrow-screen actual-hours editors without automatic picker focus
- [x] Keep closed household shift labels tied to saved actual-time confirmation
- [x] Return verified caregiver names for direct upcoming-period PDF exports
- [x] Restore Safari content scrolling only after its saved range is available
- [x] Limit Safari chrome overrides to normal phone browser tabs
- [x] Keep caregiver shift notes visible with the keyboard open
- [x] Throttle household invitation email delivery
- [x] Bind manual-sync callbacks to trusted app origins
- [x] Restrict schedule publish journal writes to the server
- [x] Require exact deletion-ban ownership before restoring sign-in
- [x] Surface stale-recovery job persistence failures for safe retry
- [x] Use the shared authorized count for the Owner Needs Review tile
- [x] Reconcile native badge permission and absolute count on every resume
- [x] Add the public au pair scheduling page with existing marketing visuals and accurate FAQs
- [x] Add au pair sitemap and public internal links; leave unpublished
- [x] Refresh existing childcare, caregiver and timesheet marketing with verified PDF and integration details
- [x] Expand existing equivalent SEO pages and cross-links, preserve au pair page and leave unpublished
- [x] Unified screens for invited-only caregivers without extra setup
- [x] In-place family picker with explicitly authorized household timesheet operations
- [x] Secure restoration of authorized shift-day calendar events
- [x] Personal connected-household calendar colors

- [x] Phase 3 owner-configured caregiver event permissions, default Read Only
- [x] Phase 3 scoped event destinations and secure mutations including recurrence
- [x] Phase 3 focused permission tests and saved commit, no publication
- [x] Bind caregiver date validation to the atomic authorization snapshot
- [x] Preserve household and period in caregiver timesheet email links
- [x] Restore shared All Families filter in caregiver Today and Calendar
- [x] Preserve signed-out timesheet email destinations through authentication; validate safe returns and focused regressions
- [x] Welcome both families and independent caregivers on native sign-up
- [x] Constrain native shift datetime fields and preserve keyboard-safe scrolling
- [x] Reconcile saved independent contacts across workspace and timesheet caches
- [x] Resolve connected caregiver events by exact identity without unsafe metadata fallbacks
- [x] Preserve validated owner Activities timesheet-review destinations through authentication
- [x] Restore exact recurring-master resolution alongside caregiver slices with occurrence-only regression coverage
- [x] Align native family/caregiver sign-out with welcome navigation
- [x] Add native welcome-origin authentication back navigation
- [x] Open welcome logo and Learn more links in the external browser
- [x] Make manual Google sync durable, asynchronous, and ownership-fenced with UI status recovery
- [x] Correct temporary Google failures and safely recheck paused calendars
- [x] Correct account-wide and per-calendar successful sync reporting
- [x] Retire obsolete missing-event Google pushes with remote-absence and version/lease checks
- [x] Preserve request-to-attempt recovery, including completed coalesced sync attempts
- [x] Keep temporary deletion errors retryable and process healthy calendars despite inaccessible siblings
- [x] Prevent green Synced status when no eligible Google calendars exist
- [x] Run focused release-blocker regressions only; report changed files, migration needs and risks without production sync/publication
- [x] Require accessible-calendar proof before acknowledging ambiguous Google deletions
- [x] Select bounded outbox work across destinations without inaccessible-calendar starvation
- [x] Consolidate owner outstanding cards into Open Timesheets, preserving current summaries, review modal and attention badges
- [x] Replace Timesheets heading paragraphs with role-specific information tips and move tutorial replay to Settings, preserving first-use persistence
- [x] Keep closed Timesheets history from presenting unconfirmed scheduled hours as actual hours
- [x] Add role-specific Help & Guides entries and connect existing contextual tips
- [x] Unify startup branding and pre-paint session cover; preserve public/native welcome behavior
- [x] Coordinate native splash handoff and brief stable-layout fade; skip redundant Today prefetch
- [x] Bound pre-React native startup with a recovery watchdog and native Retry; cancel on painted handoff
- [x] Keep event/shift editor backdrop taps blur-only and confirm explicit dirty-draft dismissal; leave unpublished
- [x] Align Month navigation with visible section headings and preserve its month across view switches
- [x] Use collision-aware first names in member filter pills; leave unpublished
- [x] Clarify Schedule Builder add/edit/template actions and prevent duplicate insertions with an edit path
- [x] Add conflict resolution navigation and confirmed Clear Draft; preserve publishing protections and leave unpublished
- [x] Add nested category creation to family event forms using existing permissions, validation and settings fields; preserve drafts and leave unpublished
- [x] Extend backward-compatible weekly templates and monthly draft mapping with explicit preview
- [x] Add named template update/delete management with existing household authorization and revision guards
- [x] Resolve each unmappable monthly template shift with an explicit target date or omission before draft application
- [x] Add scoped 30-action draft Undo/Redo, preserving save history and resetting on publication or external replacement
- [x] Add previewed bulk draft selection/changes with one Undo/Redo action and existing publication/timesheet safeguards; leave unpublished
- [x] Restrict saved template writes and server-computed bulk changes to Owners without narrowing ordinary Editor scheduling
- [x] Preserve failed-publication draft history and safely fence/reconcile partial publication; leave unpublished
- [x] Align household bulk draft editing with Owner/Editor roles while preserving private and connected caregiver permissions
- [x] Add paid/unpaid caregiver classification with owner-overridable new-caregiver Timesheets defaults
- [x] Add authorized mobile Schedule Builder discovery and desktop information modal; leave unpublished
- [x] Expand Help & Guides into a shared role/device tutorial library; leave unpublished
- [x] Restore landscape Next, preserve rotation dates, support caregiver 5-Day and exclude short desktop/tablet windows
- [x] Compact Today date/filter header and role-aware action row with Quick Look placeholder; draft only, unpublished
- [x] Restore reusable isolated Daniel/Maya/Viktor examples and verify preview-only account switching; preserve Quick Look

- [x] Replace Quick Look placeholder with shared authorized seven-day calendar and upcoming-week scrolling; preserve examples, draft only
- [x] Float Quick Look over Today with content-height five/seven-day scroll-snap columns; draft only, unpublished
- [x] Stabilize Quick Look height with stationary header/Close footer and horizontal day strip; preserve data and leave unpublished

- [x] Refine Quick Look with shared event-area scrolling, conditional overflow hints, compact parent coverage and own-shift caregiver cards; draft only, unpublished
- [x] Define full-height Quick Look grid and stable scoped warm windows; reuse safe loaded data during background range extension, preserve Calendar fences; draft only, no QA/publishing
- [x] Add household-only OFC event Babysitter Needed metadata and shared calendar indicators; leave unpublished
- [x] Fix legacy unassigned childcare edits, strict desktop time parsing, exact Log Hours links and fully paid caregiver entry locks; leave unpublished

## Current screenshot integration
- [x] Compare authoritative spreadsheet with ZIP; preserve all mappings and original images.
- [x] Integrate 118 unique screenshots, 219 illustrated slots and supporting references.
- [x] Apply supplied wording corrections without changing guide IDs or slide counts.
- [x] Verify focused mapping rules (13 passed) and compilation; keep integration unpublished.

## Native calendar cache
- [x] Add Phase 3A encrypted, scoped iOS calendar snapshot storage and access-loss cleanup.
- [x] Connect owner and caregiver four-month caches to verified, fenced native snapshots.

## Account deletion corrections
- [x] Preserve precise ban ownership and atomically restore deletion bans.
- [x] Complete disconnected-caregiver deletion with bounded remote cleanup and clear copy warnings.
- [x] Run focused regressions and compilation; commit without publication or browser QA.

## App Store release blockers
- [x] Fence caregiver cleanup preparation and every destructive transport step to the active attempt.
- [x] Add dedicated five-minute Apple code retries and recoverable fresh authorization.
- [x] Update Stop Using instructions and pass 66 focused deletion/Apple regressions; keep Apple disabled and unpublished.
- [ ] Register managed apple-authorization-retry: * * * * *, /api/public/apple/authorizations, body {} (waits for approved publication; 1,440 callbacks/day when registered, approximately 0–10 seconds after each minute). Keep Apple gate unset.
- [x] Reuse Delete Account on the separate connected-caregiver Settings route.
- [x] Fence deletion cleanup, retries and finalization to the committed attempt.
- [x] Durable Apple authorization-code storage, revocation retries and manual fallback.
- [x] Validate production Apple gate configuration without enabling it; run focused checks and commit.

## Compact Edit Hours
- [x] Compact all household owner/caregiver hour editors and consolidate live totals.
- [x] Enforce owner-only payments while preserving saved payments and deletion locks.
- [x] Run focused regressions and compilation; commit without browser QA or publication.

## Production web measurement
- [x] Replace the inactive direct GA4 loader with one GTM container on eligible public production pages only.
- [x] Add analytics consent controls, Global Privacy Control handling and fixed non-sensitive event fields.
- [x] Block loaded GTM from crossing into private or credential-bearing routes; exclude native iOS and advertising tags.
- [x] Run focused tests and a build check; commit without browser QA or publication.
- [x] Reintroduce GTM with corrected router blocker semantics (false permits, true only on a boundary reload), no beforeunload prompt, and registration only while a container is active on web.
- [x] Ask every visitor for consent, keep safe UTM labels, skip signed-in visitors and sensitive addresses; add blocker, fresh-login and existing-session regression tests.

- [x] Make consent non-modal and nonblocking while keeping GTM off until explicit acceptance.
- [x] Clean recognized social parameters from safe public landing URLs before GTM starts; preserve validated UTM labels and all authentication/native boundaries.
- [x] Pass 33 focused analytics regressions and build verification without browser QA or publication.

- [x] Verify immediate consent withdrawal, persisted denial, pending-startup invalidation and single clean-document reload.
- [x] Verify conservative campaign validation and preserved descriptive UTM/social cleanup with 39 passing focused tests; commit only these fixes.

## Settings simplification
- [x] Reorganize household and connected-caregiver Settings without changing notification behavior; keep caregiver-only Help where no Activities exists.
- [x] Compact summaries and verify independent, account-scoped loading.
- [x] Run 31 focused tests, isolated desktop/mobile control checks and compilation; keep unpublished pending Apple 3.1 approval.
- Live household Settings performance remains unmeasured: the available preview account redirects to incomplete onboarding; no household data was changed.

## Account version diagnostics
- [x] Add loaded-bundle and existing-bridge iPhone version information for all roles, with safe copying.
- [x] Hide Maintenance until an explicit support request while preserving authorization.
- [x] Run seven focused tests, five isolated real-component browser scenarios and compilation; commit without publishing.
- Live household Account verification remains blocked by the preview account's onboarding; physical iPhone bridge behavior remains device-only verification.

## Personal timesheet notification preferences
- [x] Per-person Email/Push choices per event (owner: submitted, resubmitted; caregiver: ending, reminder, corrections, approved).
- [x] Period-based timing (6 PM final day, reminder 24h later) with no dependency on earlier emails.
- [x] Database change approved by the user and applied (0109).
- [x] Focused regression tests; not published, no native rebuild.
- Live household check not done: the preview account redirects to onboarding. Until publishing, the published app still uses the earlier switches.

## Single Push control for Timesheet Notifications
- [x] Remove the per-device Timesheet notifications toggle; Push switches are the only control, App icon badge stays separate.
- [x] Explicit Push-on asks iOS and registers the iPhone; other signed-in iPhones with permission register on sign-in or resume.
- [x] Email and Push default ON for anyone who has not configured them; explicit opt-outs and iOS permission decisions kept.
- [x] Heading shortened to "Timesheet Notifications" without phone truncation.
- Physical iPhone behavior needs a device check; no native rebuild, migration or publishing was done.
- [x] Registered iPhone retired on resume once every Push choice is off; Apple's prompt only for households where the person can receive timesheet alerts; earlier email opt-outs keep Email off only, Push stays default-on.
