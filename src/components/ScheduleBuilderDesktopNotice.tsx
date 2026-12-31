import { useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { CalendarDays, Copy, Monitor } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function ScheduleBuilderDesktopNotice({ desktop = false, compact = false, pending = 0, openSchedules }: {
  desktop?: boolean;
  compact?: boolean;
  pending?: number;
  openSchedules?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const openBuilder = () => {
    if (desktop) void navigate({ to: "/babysitter-schedule" });
    else setOpen(true);
  };
  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText("www.ourfamilycalendar.com");
      toast.success("Website address copied");
    } catch {
      toast.error("Could not copy the address. www.ourfamilycalendar.com");
    }
  };
  return <>
    {compact ? <Button variant="outline" className="w-full lg:hidden" onClick={openBuilder}>Create Schedule</Button> :
    <Button type="button" variant="ghost" onClick={openSchedules ?? openBuilder}
      className="flex h-auto min-h-28 min-w-0 flex-col items-start justify-start gap-2 whitespace-normal rounded-xl border border-border-soft bg-card p-3.5 text-left">
      <span className="flex w-full items-center justify-between">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted"><CalendarDays className="h-4 w-4" aria-hidden /></span>
        {pending > 0 && <span aria-label={pending + " pending"} className="rounded-full bg-destructive px-1.5 text-[10px] font-bold text-destructive-foreground">{pending}</span>}
      </span>
      <span className="min-w-0"><span className="block text-sm font-bold">Schedules</span><span className="block text-xs text-muted-foreground">Build, review &amp; approve.</span></span>
    </Button>}
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <Monitor className="h-8 w-8 text-primary" aria-hidden />
          <DialogTitle>Childcare Schedule Builder</DialogTitle>
          <DialogDescription>{compact?"Create the initial schedule on the desktop website. Review, revise and approve schedules on your phone.":"Plan childcare schedules on your computer."}</DialogDescription>
        </DialogHeader>
        <ul className="list-disc space-y-2 pl-5 text-sm">
          <li>Build weekly and monthly childcare schedules.</li>
          <li>Save reusable seasonal templates.</li>
          <li>Assign multiple caregivers and adjust shifts.</li>
          <li>Review and publish schedules to the family calendar.</li>
        </ul>
        <p className="text-sm text-muted-foreground">Available on desktop. To access the Schedule Builder, sign into Our Family Calendar on your computer at www.ourfamilycalendar.com.</p>
        <DialogFooter>
          <Button variant="outline" onClick={() => void copyAddress()} className="whitespace-normal"><Copy className="h-4 w-4" aria-hidden />Copy Website Address</Button>
          <Button onClick={() => setOpen(false)}>Got It</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </>;
}
