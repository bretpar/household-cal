import type { ReactNode } from "react";
import { format } from "date-fns";

/** Presentation only: callers retain their own filters and authorized actions. */
export function TodayHeader({ date, filter, action, extraAction, quickLook }: {
  date: Date;
  filter: ReactNode;
  action: ReactNode;
  extraAction?: ReactNode;
  quickLook: ReactNode;
}) {
  return <header className="space-y-2">
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
      <div className="min-w-0">
        <p className="text-xs font-bold tracking-wide text-muted-foreground uppercase">{format(date, "EEEE")}</p>
        <h1 className="text-2xl font-bold sm:text-3xl">{format(date, "MMMM d")}</h1>
      </div>
      {filter}
    </div>
    <div className={action ? "grid grid-cols-2 gap-3" : "grid grid-cols-1 gap-3"}>
      {action}
      {quickLook}
    </div>
    {extraAction}
  </header>;
}