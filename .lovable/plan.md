# Sick Time and PTO on timesheets

## What you get

- **Per-babysitter controls.** In Settings → Family Members, each paid caregiver with Timesheets on gets two switches: "Sick Time" and "PTO". Both start off, so nothing changes for anyone until you turn one on.
- **Adjust Time.** When a shift is opened for adjusting, the editor shows a "Sick Time hours" and/or "PTO hours" field (default 0), only for the types that caregiver has turned on. This applies to the caregiver's own editor, the owner's review editor, and the owner-managed time card editor.
- **Partial day.** Keep the worked start/end and add leave hours, for example 5 worked + 3 sick.
- **Full day.** A "Did not work this shift" option sets worked hours to 0 so the whole day is leave. A leave day with no scheduled shift uses the existing "Add shift" flow with the same option.
- **Totals everywhere.** Each shift shows worked, sick and PTO hours separately. Period summaries show Worked, Sick Time, PTO and **Total payable hours** (worked + sick + PTO) in the caregiver timesheet, owner review/approval, timesheet emails and PDFs. Leave lines appear only when there is leave, so sheets without leave look the same as today.

## Rules

- Leave hours are stored separately and never change worked start/end times or the calendar event; nothing is sent to calendar sync.
- Each leave field accepts 0–24 hours per shift, rounded to two decimals.
- A leave type that is off for a caregiver cannot be added or increased. Hours already recorded stay visible and counted if you later turn the type off.
- Leave follows the same counting rule as worked hours: a shift that is excluded or has an unresolved conflict does not add leave to totals.
- A shift carrying leave hours is treated like a confirmed shift during schedule refresh: it is not regenerated or dropped, and it follows a same-date replacement event the same way confirmed hours do today.
- Editing permissions are unchanged: caregivers edit only Draft / Needs correction sheets, owners edit Submitted / Approved sheets and managed time cards, finalized and closed sheets stay read-only.
- **Payment protections.** "Already paid" is capped at the shift's payable hours (worked + leave) instead of worked hours only, and a shift counts as fully paid when paid hours reach payable hours. With no leave this is identical to today. Paid shifts still cannot be removed, and caregivers still cannot change fully paid shifts.
- No balances, accruals, or leave limits.

## Out of scope

- Independent caregiver workspace (private clients, no household approval). It uses separate storage; leave is added only to household timesheets.
- Marketing pages, help guides and screenshots.
- Browser QA and publishing.

## Build steps

1. Database change (one new migration, additive only).
2. Server: accept and validate leave hours in the three existing save paths; expose the two per-caregiver switches.
3. Shared totals helper and paid-cap update.
4. Screens: Family Member switches, three editors, shift cards, period summaries.
5. Emails and PDFs.
6. Focused tests, then build check and commit.

## Technical details

**Schema (new migration; 0098–0100 untouched)**
- `timesheet_entries.sick_hours numeric NOT NULL DEFAULT 0`, `pto_hours numeric NOT NULL DEFAULT 0`, with CHECK 0–24 each.
- `family_members.sick_time_enabled boolean NOT NULL DEFAULT false`, `pto_enabled boolean NOT NULL DEFAULT false`.
- `save_timesheet_entry_atomic` and `owner_save_managed_entry_atomic`: replace with versions adding `_sick_hours numeric DEFAULT 0`, `_pto_hours numeric DEFAULT 0` (old signature dropped in the same migration so named-argument calls from the published app keep working and no overload ambiguity arises). Inside, reject a non-zero increase for a type disabled on the member.
- `correct_timesheet_entry_atomic`: allow `sick_hours` / `pto_hours` in `_patch` with the same enablement check; verify its key handling first.
- `guard_timesheet_entry_write`: fully-paid test becomes `paid_hours >= worked + sick + pto`; leave columns join the list of fields a caregiver cannot change on a fully paid entry.
- `refresh_timesheet_atomic`: add "has leave hours" to the protected-entry predicate. Confirm snapshots built with `to_jsonb` pick up the new columns; add them explicitly if a column list is used.
- Zero worked hours: allow `actual_end = actual_start`; confirm no existing constraint forbids it.

**Server (`src/lib/timesheets.functions.ts`, `timesheets.server.ts`, `caregiver-management.functions.ts`, `babysitter-shifts.functions.ts`)**
- `leaveInput` zod fields (`sick_hours`, `pto_hours`, optional, default 0) and `no_work: boolean` on `saveTimesheetEntry`, `ownerEditEntry`, `ownerSaveManagedEntry`; `no_work` skips the overnight wrap and stores end = start.
- `paidPatch` caps at payable hours; `timesheetEntryFullyPaid` uses payable hours.
- New pure `timesheetHourTotals(entries)` → `{ worked, sick, pto, payable }` over `countsTowardTotals` entries; `paidSummaryTotals` remaining uses payable.
- `loadEntries` selects the new columns; `TimesheetView` carries `sick_time_enabled` / `pto_enabled` for the caregiver.
- Owner-only server function to set the two switches, next to the existing per-caregiver Timesheets toggle.

**UI (reuse existing components)**
- New small `TimesheetLeaveFields` beside `TimesheetPaidFields`, used by `EntryEditor` (HouseholdCaregiverTimesheet), `OwnerEntryEditor` and `ManagedEntryEditor` (TimesheetSettings). Session drafts (`timesheet-draft-session.ts`) include leave inputs.
- `ShiftCard` / `ShiftDetailsSummary` show leave chips; period summary cards and `PaidSummary` show the four totals.
- `FamilyMemberSettings`: two switches under the existing Timesheets switch.

**Emails and PDFs**
- `timesheet-notify.server.ts` + `timesheet-emails.tsx`: totals line becomes worked / sick / PTO / total payable when leave exists (submission, approved and other templates that show hours).
- `caregiver-timesheet-pdf.ts` rows gain optional `sickHours` / `ptoHours`; extra columns and totals lines render only when present. `household-timesheet-pdf.ts` fills them.

**Tests**
- pglite suite: leave saved and preserved across refresh and same-date reassociation; disabled type rejected; fully paid uses payable hours; paid shift with leave cannot be removed; finalized sheet untouched; zero-worked full-day leave.
- Unit: `timesheetHourTotals`, paid cap, PDF/email totals with and without leave.
