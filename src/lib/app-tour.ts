import { gettingStartedSlides } from "@/lib/help-guides";

/** New accounts only: established users are always manual-only for this version. */
export const TOUR_VERSION = 1;
export const TOUR_LAUNCH_DATE = "2026-10-09T01:16:13Z";
export type TourStatus = "completed" | "dismissed";
export const tourStorageKey = (userId: string, version: number = TOUR_VERSION) => `ofc:app-tour:v${version}:${userId}`;
/** Independent caregiver tour: own app_tour_states version so household tour history never suppresses it. */
export const CAREGIVER_TOUR_VERSION = 101;
export const CAREGIVER_TOUR_LAUNCH_DATE = "2026-11-30T07:30:00Z";
/** Auto-start only for caregivers who finish onboarding after launch; everyone else replays from Help & Guides. */
export function shouldAutoStartCaregiverTour(onboardingFinishedAt: string | null | undefined, saved: string | null): boolean {
  return saved === null && !!onboardingFinishedAt && Date.parse(onboardingFinishedAt) >= Date.parse(CAREGIVER_TOUR_LAUNCH_DATE);
}

export function shouldAutoStartTour(createdAt: string, saved: string | null): boolean {
  return saved === null && Number.isFinite(Date.parse(createdAt)) && Date.parse(createdAt) >= Date.parse(TOUR_LAUNCH_DATE);
}

export interface TourStep {
  id: string;
  title: string;
  description: string;
  /** Existing bottom tab to highlight, never a navigation destination. */
  tab: "/today" | "/calendar" | "/activities" | "/timesheet" | "/settings" | "/family"
    | "/caregiver/today" | "/caregiver/calendar" | "/caregiver/timesheets" | "/caregiver/settings";
}

const stepIds = ["today", "calendar", "activities", "settings"] as const;

export function caregiverTourSteps(): TourStep[] {
  const tabs: TourStep["tab"][] = ["/caregiver/today", "/caregiver/calendar", "/caregiver/timesheets", "/caregiver/settings"];
  return gettingStartedSlides("both", true).map((step, index) => ({
    id: stepIds[index] ?? "settings",
    tab: tabs[index] ?? "/caregiver/settings",
    title: step.heading,
    description: step.description,
  }));
}

export function tourSteps(caregiver: boolean, owner: boolean, timesheets: boolean, canEdit = owner): TourStep[] {
  const tabs: TourStep["tab"][] = caregiver
    ? ["/today", "/calendar", timesheets ? "/timesheet" : "/calendar", "/settings"]
    : ["/today", "/calendar", "/activities", "/family"];
  return gettingStartedSlides(caregiver ? "connected" : owner ? "owner" : canEdit ? "editor" : "viewer", timesheets).map((step, index) => ({
    id: stepIds[index] ?? "settings",
    tab: tabs[index] ?? (caregiver ? "/settings" : "/family"),
    title: step.heading,
    description: step.description,
  }));
}
