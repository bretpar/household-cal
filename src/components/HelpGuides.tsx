import { useEffect, useState } from "react";
import { BookOpen, ChevronRight, RotateCcw } from "lucide-react";
import { useAppTourReplay } from "@/components/AppTour";
import { TutorialViewer, tutorialIcons } from "@/components/TutorialViewer";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { helpGuidesFor, type HelpGuideGroup, type HelpGuideId, type HelpGuideOptions, type TutorialAudience } from "@/lib/help-guides";

export function HelpGuides({ audience, initialGuide = "timesheets", variant = "button", timesheets, calendarEditable }: {
  audience: TutorialAudience;
  initialGuide?: HelpGuideId;
  variant?: "button" | "tile" | "link";
  timesheets?: boolean;
  calendarEditable?: boolean;
}) {
  const [device, setDevice] = useState<"mobile" | "desktop">("mobile");
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<HelpGuideId | null>(null);
  const replayTour = useAppTourReplay();
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1024px)");
    const update = () => setDevice(media.matches ? "desktop" : "mobile");
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  const options: HelpGuideOptions = { device, ...(timesheets === undefined ? {} : { timesheets }), ...(calendarEditable === undefined ? {} : { calendarEditable }) };
  const guides = helpGuidesFor(audience, options);
  const selectedGuide = guides.find(guide => guide.id === selected);
  const show = () => {
    setSelected(variant === "link" && guides.some(guide => guide.id === initialGuide) ? initialGuide : null);
    setOpen(true);
  };
  const guideTitle = guides.find(guide => guide.id === initialGuide)?.title ?? "Help & Guides";
  const closeDialog = (next: boolean) => {
    setOpen(next);
    if (!next) setSelected(null);
  };
  const replay = replayTour ? () => {
    closeDialog(false);
    replayTour();
  } : null;

  return <>
    {variant === "tile" ? <Button type="button" variant="ghost" onClick={show}
      className="flex h-auto min-h-28 min-w-0 flex-col items-start justify-start gap-2 whitespace-normal rounded-xl border border-border-soft bg-card p-3.5 text-left">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted"><BookOpen className="h-4 w-4" aria-hidden /></span>
      <span className="min-w-0"><span className="block text-sm font-bold">Help & Guides</span><span className="block text-xs text-muted-foreground">Tutorials & how-tos</span></span>
    </Button> : variant === "link" ? <button type="button" onClick={show} className="inline-flex min-h-8 items-center gap-1 text-xs font-semibold text-primary underline-offset-4 hover:underline">
      Open {guideTitle} guide<ChevronRight className="size-3.5" aria-hidden />
    </button> : <Button type="button" variant="outline" onClick={show} className="min-h-11 w-full justify-start rounded-xl">
      <BookOpen className="size-4" aria-hidden />Help & Guides
    </Button>}
    <Dialog open={open} onOpenChange={closeDialog}>
      <DialogContent mobileViewportSafe className={selectedGuide ? "h-[92dvh] max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-1rem)] flex w-[95vw] max-w-[95vw] flex-col gap-0 p-3 max-sm:pt-3 sm:h-[min(92dvh,56rem)] sm:max-w-3xl sm:p-5 lg:h-[min(88dvh,48rem)] lg:max-w-5xl lg:px-8 lg:py-6" : "sm:max-w-xl"}>
        {selectedGuide ? <TutorialViewer key={selectedGuide.id} guide={selectedGuide} onClose={() => setSelected(null)} onFinished={() => setSelected(null)} onReplayTour={replay} /> : <>
          <DialogHeader>
            <DialogTitle>Help & Guides</DialogTitle>
            <DialogDescription>Step-by-step tutorials for the tools available to you.</DialogDescription>
          </DialogHeader>
          <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
            {replay ? <Button type="button" onClick={replay} className="min-h-11 w-full justify-start rounded-xl">
              <RotateCcw className="size-4" aria-hidden />Replay App Introduction
            </Button> : null}
            {(["Getting Started", "Activities & Childcare"] as HelpGuideGroup[]).map(group => {
              const items = guides.filter(guide => guide.group === group);
              if (!items.length) return null;
              return <section key={group} className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">{group}</h3>
                {items.map(guide => {
                  const Icon = tutorialIcons[guide.icon];
                  return <button key={guide.id} type="button" onClick={() => setSelected(guide.id)} className="flex w-full items-center gap-3 rounded-xl border border-border-soft bg-card p-3 text-left hover:bg-secondary">
                    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted text-primary"><Icon className="size-4" aria-hidden /></span>
                    <span className="min-w-0 flex-1"><span className="block text-sm font-bold">{guide.title}</span><span className="block text-xs leading-relaxed text-muted-foreground">{guide.summary}</span></span>
                    <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                  </button>;
                })}
              </section>;
            })}
          </div>
        </>}
      </DialogContent>
    </Dialog>
  </>;
}
