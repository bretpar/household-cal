import { cn } from "@/lib/utils";
export function CalendarWeekdays({
  WEEKDAYS,
  compact = false,
  fill = false,
}: {
  WEEKDAYS: string[];
  compact?: boolean;
  fill?: boolean;
}) {
  return (
    <div className="grid shrink-0 grid-cols-7 border-b border-border-soft bg-surface-muted">
      {WEEKDAYS.map((day) => (
        <div
          key={day}
          className={cn(
            "text-center text-[11px] font-bold tracking-wide text-muted-foreground uppercase",
            compact ? "py-0.5" : fill ? "py-1 sm:py-2" : "py-2",
          )}
        >
          <span className="hidden sm:inline">{day}</span>
          <span className="sm:hidden">{day[0]}</span>
        </div>
      ))}
    </div>
  );
}
