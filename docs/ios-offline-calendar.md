# Phase 1 · Offline calendar

The hosted application stays authoritative. A new signed iOS binary and the matching hosted calendar/guard changes are required. Existing installations cannot reconstruct offline authorization from old snapshots. After installing, sign in online and allow a successful calendar load. No database migration, extra service, Google scope, EventKit access or push switch is required.

## What is saved

CalendarCache seals one rolling display snapshot with the existing device-only Keychain key, AES-GCM, complete file protection and backup exclusion. The native reader is outside the JS snapshot namespace. The snapshot stores presentation rows and coverage for up to 240 dates per stream within a 5 MB total limit. It contains no editable event models, notes, location, pay data or credentials. The viewer uses system serif and rounded fonts with OFC's cream and navy colors.

Only verified owner/editor responses may populate household events, including imported Google events. A caregiver sees their own private work shifts and assigned shifts from the server-authorized connected responses. Connected calendar records never hydrate an online query. Expanding a visible recurring event and making a day empty use the online occurrence rules. The last refresh at the top is the newest cached day. The selected day shows its own oldest contributing refresh.

Authorization lasts at most **24 hours per household day** or **4 hours per caregiver day** after a successful fetch. Reading the file cannot renew it. Only the last verified account and scope are available on an unlocked phone. A new session replaces the old projection. Sign-out, confirmed loss of access, changed scope and caregiver permission changes retire affected data. Remote revocation while the phone is disconnected cannot be learned until reconnection. Never treat offline availability as current server authorization.

The native recovery overlay opens Today, Month and a five-day Quick Look without loading the hosted bundle. Navigation and retry are its only actions. Uncached dates are labeled separately from cached empty days. Missing, locked, expired or unreadable data leaves the standard retry screen. A cold reconnect retries the hosted page. A warm calendar outage covers the live document and refreshes its existing queries on reconnect. No changes are queued offline.

## Signed-device acceptance

1. Use fictional QA data. Online, visit Today and adjacent months containing a household event, imported Google series with a deleted occurrence, overnight event, all-day entry and several shifts. Compare schedules and dates with the server.
2. Enable airplane mode, terminate the app and launch from the icon. Repeat after iOS reclaims the process and after a reboot and unlock. Verify all three views, small-screen safe areas, VoiceOver, range gaps, refresh labels and absence of editable controls. Confirm no first-run data on a clean install.
3. Repeat with a caregiver linked to two households. Verify only their assigned shifts and private work. Remove access, reassign a shift and change a role while online, then cold-launch offline. Switch accounts and sign out. Check the prior account is never selectable or displayed.
4. Test lock, app switcher privacy, clock rollback, expiry while viewing and after termination. Check expired ranges disappear and the final expiry leaves retry only.
5. Make a change on another QA device while disconnected. Restore Wi-Fi or cellular without tapping Retry. Verify a new authorized fetch, the other device's change and no duplicate or replayed writes. Repeat for a warm interruption and Wi-Fi without internet. Verify existing native links and normal online navigation after recovery.
