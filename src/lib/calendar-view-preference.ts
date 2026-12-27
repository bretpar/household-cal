import { usePhoneCalendarLayout } from "@/hooks/use-mobile";
import { defaultViewForScreen, defaultViewPatch } from "@/lib/calendar-initial-view";
import { useUserPreferences, type CalendarViewMode } from "@/lib/user-preferences";

/** Calendar view modes, shared by the Calendar page and the Preferences screen. */
export type { CalendarViewMode };

export const CALENDAR_VIEW_LABEL: Record<CalendarViewMode, string> = {
  month: "Month",
  week: "Week",
  day: "Day",
};

/**
 * Per-user default calendar view for the current screen size (phone or
 * larger), stored in the backend so it follows the user across devices.
 * Reading and saving both act on the current size only. The legacy `scope`
 * argument is ignored.
 */
export function useDefaultCalendarView(_scope?: string | null | undefined) {
  const { defaultView, mobileDefaultView, ready, savePreferences } = useUserPreferences();
  const { isPhoneScreen } = usePhoneCalendarLayout();
  const saved = { defaultView, ...(mobileDefaultView ? { mobileDefaultView } : {}) };
  return {
    defaultView: ready ? defaultViewForScreen(saved, isPhoneScreen) : null,
    ready,
    isPhoneScreen,
    setDefaultView: (next: CalendarViewMode) => {
      void savePreferences(defaultViewPatch(saved, isPhoneScreen, next));
    },
  };
}
