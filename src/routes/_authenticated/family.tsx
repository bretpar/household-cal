import { Link, createFileRoute, redirect } from "@tanstack/react-router";
import {
  BellRing,
  CalendarDays,
  ClipboardList,
  House,
  Heart,
  UserRound,
} from "lucide-react";



import { AccountDeletion } from "@/components/AccountDeletion";
import { AccountVerificationStatus, SectionPlaceholder, VerifiedOnly, prefetchAccountVerification, useIsGuestAccount } from "@/components/GuestAccess";
import { AppShell } from "@/components/AppShell";
import { ParentOnly } from "@/components/CaregiverGate";
import { CalendarAppearanceSettings } from "@/components/CalendarAppearanceSettings";
import { ChangePasswordDialog } from "@/components/ChangePasswordDialog";

import { CalendarDefaultViewSetting } from "@/components/CalendarDefaultViewSetting";
import { BuildDiagnostics } from "@/components/BuildDiagnostics";
import { CaregiverVisibilityDiagnostic } from "@/components/CaregiverVisibilityDiagnostic";
import { DeveloperTools } from "@/components/DeveloperTools";
import { GoogleCalendarMaintenance } from "@/components/GoogleCalendarMaintenance";
import { HelpGuides } from "@/components/HelpGuides";
import { EmailSummarySettings } from "@/components/EmailSummarySettings";
import { EventCategorySettings } from "@/components/EventCategorySettings";
import { FamilyMemberSettings } from "@/components/FamilyMemberSettings";
import { HouseholdAccess } from "@/components/HouseholdAccess";
import { SettingsSection } from "@/components/SettingsSection";
import { SignOutButton } from "@/components/SignOutButton";
import { TimesheetSettings } from "@/components/TimesheetSettings";
import { WeekStartSetting } from "@/components/WeekStartSetting";
import { useCalendar } from "@/lib/calendar-store";
import { hasFeature } from "@/lib/features";
import { useTimesheetsStatus } from "@/lib/use-timesheets-status";
import { SUPPORT_EMAIL } from "@/lib/support-contact";



export const Route = createFileRoute("/_authenticated/family")({
  head: () => ({
    meta: [
      { title: "Family & Settings — Family Calendar" },
      {
        name: "description",
        content:
          "Household members, colors, roles, caregiver access and calendar settings in one place.",
      },
      { property: "og:title", content: "Family & Settings — Family Calendar" },
      {
        property: "og:description",
        content: "Manage who is on the calendar, their colors and their access level.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: (search: Record<string, unknown>): { timesheet?: string } =>
    typeof search["timesheet"] === "string" ? { timesheet: search["timesheet"] } : {},
  // Older owner emails linked here; review now lives in Activities.
  beforeLoad: ({ search }) => {
    if (search.timesheet) throw redirect({ to: "/activities", search: { tab: "timesheets", timesheet: search.timesheet } });
  },
  loader: ({ context }) => prefetchAccountVerification(context.queryClient),
  component: FamilyPageRoute,
});

const ROLE_LABEL: Record<string, string> = {
  owner: "Owner · full access",
  editor: "Editor · can add and edit",
  viewer: "Viewer · view only",
};

function FamilyPageRoute() {
  return (
    <ParentOnly>
      <FamilyPage />
    </ParentOnly>
  );
}

function FamilyPage() {
  const { family, role, isOwner } = useCalendar();
  const guest = useIsGuestAccount();
  const timesheets = useTimesheetsStatus();


  return (

    <AppShell>
      <div className="space-y-5">
        <header>
          <h1 className="text-2xl font-bold sm:text-3xl">Settings</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage {family?.name ?? "your family"}'s calendar, connections and household.
          </p>
        </header>

        <SettingsSection
          title="Calendar"
          description="Default view, week layout, categories and appearance"
          icon={<CalendarDays className="h-5 w-5" aria-hidden />}
        >
          <div className="divide-y divide-border-soft overflow-hidden rounded-2xl border border-border-soft bg-card">
            <CalendarDefaultViewSetting />
            <WeekStartSetting />
          </div>
          <CalendarAppearanceSettings />
          <EventCategorySettings />
        </SettingsSection>

        {guest === undefined ? <SectionPlaceholder /> : null}
        <VerifiedOnly><SettingsSection
          title="Notifications / Emails"
          description="Schedule helpful calendar summaries"
          icon={<BellRing className="h-5 w-5" aria-hidden />}
        >
          <EmailSummarySettings />
        </SettingsSection></VerifiedOnly>

        <SettingsSection
          title="Household"
          description="Family members, colors, invitations and access"
          icon={<House className="h-5 w-5" aria-hidden />}
        >
          <FamilyMemberSettings scope="family" />
          <VerifiedOnly><HouseholdAccess /></VerifiedOnly>
        </SettingsSection>

        {isOwner && !guest ? <Link to="/activities" search={{ tab: "caregivers" }} className="flex items-center gap-3 rounded-2xl border border-border-soft bg-card p-4 text-sm shadow-soft hover:bg-secondary">
          <Heart className="h-5 w-5 shrink-0" aria-hidden />
          <span className="min-w-0 flex-1"><span className="block font-bold">Caregivers</span><span className="block text-muted-foreground">Caregiver profiles, access, timesheets and childcare scheduling now live in Activities.</span></span>
        </Link> : null}

        {isOwner && guest === undefined ? <SectionPlaceholder /> : null}
        {isOwner && guest === false ? (
          <SettingsSection
            title="Timesheets"
            description="Pay periods and timesheet emails"
            icon={<ClipboardList className="h-5 w-5" aria-hidden />}
          >
            <TimesheetSettings />
          </SettingsSection>
        ) : null}



        <SettingsSection
          title="Help & Guides"
          description="Role-specific tutorials and replayable guidance"
          icon={<Heart className="h-5 w-5" aria-hidden />}
        >
          <HelpGuides audience={role ?? "viewer"} timesheets={isOwner && timesheets.active && hasFeature("timesheets", { familyId: family?.id })} />
        </SettingsSection>

        <SettingsSection
          title="Account"
          description="Your access level and sign-in controls"
          icon={<UserRound className="h-5 w-5" aria-hidden />}
        >
          <div className="rounded-2xl border border-border-soft bg-card p-4">
            <p className="text-sm font-bold">Signed-in access</p>
            <p className="mt-1 text-xs text-muted-foreground">
              {role ? ROLE_LABEL[role] ?? role : "Household member"}
            </p>
          </div>
          <AccountVerificationStatus />
          <VerifiedOnly><ChangePasswordDialog /></VerifiedOnly>
          <AccountDeletion />
          <VerifiedOnly>
            <GoogleCalendarMaintenance>
              <BuildDiagnostics />
              <CaregiverVisibilityDiagnostic />
              <DeveloperTools />
            </GoogleCalendarMaintenance>
          </VerifiedOnly>
        </SettingsSection>


        <section className="space-y-3 border-t border-border-soft pt-5" aria-label="Account security">
          <SignOutButton />
          <p className="text-center text-xs text-muted-foreground">
            Signs out this device only. Your other devices stay signed in.
          </p>
          <p className="text-center text-xs text-muted-foreground">
            Need help?{" "}
            <a
              href={`mailto:${SUPPORT_EMAIL}`}
              className="underline underline-offset-2"
            >
              {SUPPORT_EMAIL}
            </a>
          </p>
        </section>


        <footer className="space-y-2 rounded-3xl border border-dashed border-border bg-surface-muted/50 p-4 text-center">
          <nav className="flex items-center justify-center gap-4 text-sm font-semibold">
            <Link to="/privacy" className="text-muted-foreground transition-colors hover:text-foreground">
              Privacy Policy
            </Link>
            <Link to="/terms" className="text-muted-foreground transition-colors hover:text-foreground">
              Terms of Service
            </Link>
          </nav>
          <p className="text-xs text-muted-foreground">© 2026 Our Family Calendar</p>
        </footer>
      </div>
    </AppShell>
  );
}

