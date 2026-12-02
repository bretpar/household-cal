import { useEffect, useState } from "react";
import { ArrowLeft, ArrowRight, CircleHelp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { supabase } from "@/integrations/supabase/client";
import { TIMESHEETS_TUTORIAL_VERSION, timesheetsTutorialSteps, type TimesheetsTutorialAudience } from "@/lib/timesheets-tutorial";
import { tourStorageKey, type TourStatus } from "@/lib/app-tour";

/** First-use Timesheets tutorial plus its replay button; state persists in app_tour_states like the app tour. */
export function TimesheetsTutorial({ audience }: { audience: TimesheetsTutorialAudience }) {
  const version = TIMESHEETS_TUTORIAL_VERSION[audience === "owner" ? "owner" : "caregiver"];
  const steps = timesheetsTutorialSteps(audience);
  const [userId, setUserId] = useState<string | null>(null);
  const [index, setIndex] = useState<number | null>(null);
  useEffect(() => {
    let live = true;
    void supabase.auth.getSession().then(async ({ data }) => {
      const id = data.session?.user.id;
      if (!live || !id) return;
      setUserId(id);
      try { if (localStorage.getItem(tourStorageKey(id, version))) return; } catch { /* ignore */ }
      const { data: row, error } = await supabase.from("app_tour_states").select("status").eq("user_id", id).eq("tour_version", version).maybeSingle();
      if (!live || error) return;
      if (row) { try { localStorage.setItem(tourStorageKey(id, version), JSON.stringify({ status: row.status })); } catch { /* ignore */ } return; }
      setIndex(0);
    }).catch(() => {});
    return () => { live = false; };
  }, [version]);
  const finish = (status: TourStatus) => {
    setIndex(null);
    if (!userId) return;
    try { localStorage.setItem(tourStorageKey(userId, version), JSON.stringify({ status, at: new Date().toISOString() })); } catch { /* local cache only */ }
    void supabase.from("app_tour_states").upsert({ user_id: userId, tour_version: version, status, updated_at: new Date().toISOString() }, { onConflict: "user_id,tour_version" }).then(() => {}, () => {});
  };
  const step = index === null ? undefined : steps[index];
  const last = index === steps.length - 1;
  return <>
    <Button variant="ghost" size="icon" className="size-9 shrink-0 rounded-full text-muted-foreground" aria-label="How timesheets work" onClick={() => setIndex(0)}><CircleHelp className="size-5" /></Button>
    <Dialog open={!!step} onOpenChange={o => { if (!o) finish("dismissed"); }}>
      <DialogContent className="sm:max-w-sm">
        {step && <>
          <DialogHeader>
            <p className="text-xs font-semibold text-muted-foreground" aria-live="polite">Step {(index ?? 0) + 1} of {steps.length}</p>
            <DialogTitle>{step.title}</DialogTitle>
            <DialogDescription className="text-sm leading-relaxed">{step.description}</DialogDescription>
          </DialogHeader>
          <div className="flex items-center justify-between gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={() => finish("dismissed")}>Skip</Button>
            <div className="flex gap-1">
              <Button variant="ghost" size="sm" disabled={index === 0} onClick={() => setIndex(i => Math.max(0, (i ?? 0) - 1))}><ArrowLeft />Back</Button>
              <Button size="sm" onClick={() => last ? finish("completed") : setIndex(i => (i ?? 0) + 1)}>{last ? "Get started" : <>Next<ArrowRight /></>}</Button>
            </div>
          </div>
        </>}
      </DialogContent>
    </Dialog>
  </>;
}
