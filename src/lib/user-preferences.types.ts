/** date-fns weekStartsOn value: 0 = Sunday, 1 = Monday. */
export type WeekStart = 0 | 1;
export type CalendarViewMode = "month" | "week" | "day";

export interface UserPreferences {
  weekStart: WeekStart;
  /** Default view on larger screens (tablets and computers). */
  defaultView: CalendarViewMode;
  /** Default view on phones; absent until chosen, when phones follow `defaultView`. */
  mobileDefaultView?: CalendarViewMode;
}
