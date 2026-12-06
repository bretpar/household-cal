import { useState } from "react";
import { CalendarDays, ChevronRight, Copy, Monitor } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function ScheduleBuilderDesktopNotice() {
  const [open, setOpen] = useState(false);
  const copyAddress = async () => {
    try {
      await navigator.clipboard.writeText("www.ourfamilycalendar.com");
      toast.success("Website address copied");
    } catch {
      toast.error("Could not copy the address. www.ourfamilycalendar.com");
    }
  };
  return <>
    <Button variant="ghost" onClick={() => setOpen(true)} className="flex h-auto w-full justify-start gap-3 whitespace-normal rounded-xl border border-border-soft bg-card p-3.5 text-left lg:hidden">
      <CalendarDays className="h-5 w-5 shrink-0 text-primary" aria-hidden />
      <span className="min-w-0 flex-1 text-sm font-bold">Childcare Schedule Builder</span>
      <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
    </Button>
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <Monitor className="h-8 w-8 text-primary" aria-hidden />
          <DialogTitle>Childcare Schedule Builder</DialogTitle>
          <DialogDescription>Plan childcare schedules on your computer.</DialogDescription>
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