import { createFileRoute } from "@tanstack/react-router";
import { MyFamiliesSection } from "@/components/MyFamiliesSection";

import { AppShell } from "@/components/AppShell";
import { AppBadgeToggle } from "@/components/TimesheetSettings";
import { CaregiverOnly } from "@/components/CaregiverGate";
import { ChangePasswordDialog } from "@/components/ChangePasswordDialog";
import { AccountDeletion } from "@/components/AccountDeletion";

import { MemberBadge } from "@/components/MemberBadge";
import { SignOutButton } from "@/components/SignOutButton";
import { AccountVerificationStatus, prefetchAccountVerification } from "@/components/GuestAccess";
import { TimesheetNotificationPreferences } from "@/components/TimesheetNotificationPreferences";
import { AccountEmail } from "@/components/AccountEmail";
import { BuildDiagnostics } from "@/components/BuildDiagnostics";
import { SettingsSection } from "@/components/SettingsSection";
import { HelpGuides } from "@/components/HelpGuides";
import { calendarIconComponent } from "@/lib/calendar-icons";
import { useCalendar } from "@/lib/calendar-store";
import { hasFeature } from "@/lib/features";
import { useTimesheetsStatus } from "@/lib/use-timesheets-status";
import { styleForColor, type MemberColor } from "@/lib/family-data";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authenticated/settings")({
  head: () => ({
    meta: [
      { title: "Caregiver Settings — Family Calendar" },
      { name: "description", content: "Your household, family colors and calendars you can view." },
      { property: "og:title", content: "Caregiver Settings — Family Calendar" },
      { property: "og:description", content: "Read-only caregiver settings." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  loader: ({ context }) => prefetchAccountVerification(context.queryClient),
  component: CaregiverSettingsRoute,
});

function CaregiverSettingsRoute() {
  return (
    <CaregiverOnly fallback="/family">
      <CaregiverSettings />
    </CaregiverOnly>
  );
}

function CaregiverSettings() {
  const { family, members, sources } = useCalendar();
  const timesheets = useTimesheetsStatus();
  const visibleMembers = members.filter((m) => m.active !== false);
  const visibleSources = sources.filter((s) => s.active && s.calendar_kind !== "legacy_internal");

  return (
    <AppShell>
      <div className="space-y-3">
        <header>
          <h1 className="text-2xl font-bold sm:text-3xl">Settings</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {family?.name ?? "Your household"} · Caregiver
          </p>
        </header>

        <p className="rounded-2xl border border-dashed border-border bg-surface-muted/50 p-4 text-sm text-muted-foreground">
          Your calendar access and schedule visibility are managed by your family.
        </p>

        <MyFamiliesSection context="household" />

        <section className="space-y-2">
          <h2 className="text-sm font-bold tracking-wide text-muted-foreground uppercase">Family</h2>
          <div className="divide-y divide-border-soft overflow-hidden rounded-2xl border border-border-soft bg-card">
            {visibleMembers.map((m) => (
              <div key={m.id} className="flex items-center gap-3 px-4 py-3">
                <MemberBadge id={m.id} />
                <span className="text-sm font-semibold">{m.name}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <h2 className="text-sm font-bold tracking-wide text-muted-foreground uppercase">Calendars</h2>
          <div className="divide-y divide-border-soft overflow-hidden rounded-2xl border border-border-soft bg-card">
            {visibleSources.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">No calendars shared with you yet.</p>
            ) : (
              visibleSources.map((s) => {
                const Icon = calendarIconComponent(s.display_icon);
                return (
                  <div key={s.id} className="flex items-center gap-3 px-4 py-3">
                    <span
                      className={cn("h-5 w-5 shrink-0 rounded-md", styleForColor((s.color ?? "sky") as MemberColor).dot)}
                      aria-hidden
                    />
                    {Icon ? <Icon className="h-4 w-4 text-muted-foreground" aria-hidden /> : null}
                    <span className="text-sm font-semibold">{s.name}</span>
                  </div>
                );
              })
            )}
          </div>
        </section>

        <SettingsSection title="Emails & Notifications" description="Your personal notification preferences">
          {hasFeature("timesheets", { familyId: family?.id }) && !timesheets.loaded
            ? <div className="min-h-14 animate-pulse rounded-2xl border border-border-soft bg-card" aria-hidden />
            : timesheets.active && hasFeature("timesheets", { familyId: family?.id })
              ? <><TimesheetNotificationPreferences role="caregiver" familyId={family?.id} /><AppBadgeToggle /></> : null}
        </SettingsSection>

        <section className="space-y-2" aria-label="Help & Guides">
          <h2 className="text-sm font-bold">Help & Guides</h2>
          <HelpGuides audience="connected" timesheets={timesheets.active && hasFeature("timesheets", { familyId: family?.id })} />
        </section>

        <section className="space-y-3 border-t border-border-soft pt-5" aria-label="Account">
          <h2 className="text-sm font-bold">Account</h2>
          <AccountEmail />
          <AccountVerificationStatus />
          <ChangePasswordDialog />
          <SignOutButton />
          <AccountDeletion />
          <BuildDiagnostics />
        </section>

      </div>
    </AppShell>
  );
}

