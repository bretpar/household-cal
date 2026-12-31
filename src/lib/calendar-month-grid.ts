import { addDays, endOfMonth, endOfWeek, startOfMonth, startOfWeek } from "date-fns";

const MONDAY_FIRST = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const SUNDAY_FIRST = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function calendarMonthGrid(month: Date, weekStartsOn: 0 | 1) {
  const WEEKDAYS = weekStartsOn === 0 ? SUNDAY_FIRST : MONDAY_FIRST;
  const gridStart = startOfWeek(startOfMonth(month), { weekStartsOn });
  const gridEnd = endOfWeek(endOfMonth(month), { weekStartsOn });

  const days: Date[] = [];
  for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) days.push(d);
  const weeks = Math.max(1, Math.round(days.length / 7));

  return { WEEKDAYS, gridStart, gridEnd, days, weeks };
}
