import type { ReactNode } from "react";
import { format } from "date-fns";
import { CalendarRange } from "lucide-react";
import { Button } from "./ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "./ui/dialog";

/** Presentation only: callers retain their own filters and authorized actions. */
export function TodayHeader({ date, filter, action, extraAction }: {
  date: Date;
  filter: ReactNode;
  action: ReactNode;
  extraAction?: ReactNode;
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
      <Dialog>
        <DialogTrigger asChild>
          <Button className="h-11 min-w-0 w-full rounded-full bg-accent px-3 font-bold text-accent-foreground shadow-none hover:bg-accent/80">
            <CalendarRange aria-hidden />Quick Look
          </Button>
        </DialogTrigger>
        <DialogContent className="rounded-2xl">
          <DialogHeader><DialogTitle>Quick Look</DialogTitle><DialogDescription>Calendar functionality will be added separately.</DialogDescription></DialogHeader>
          <DialogFooter><DialogClose asChild><Button className="h-11 rounded-full">Close</Button></DialogClose></DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
    {extraAction}
  </header>;
}