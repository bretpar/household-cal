import { useId, useState } from "react";
import { BookOpen, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { helpGuidesFor, type HelpGuideId } from "@/lib/help-guides";
import type { TimesheetsTutorialAudience } from "@/lib/timesheets-tutorial";
import { cn } from "@/lib/utils";

export function HelpGuides({ audience, initialGuide = "timesheets", variant = "button" }: {
  audience: TimesheetsTutorialAudience;
  initialGuide?: HelpGuideId;
  variant?: "button" | "tile" | "link";
}) {
  const guides = helpGuidesFor(audience);
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<HelpGuideId>(initialGuide);
  const id = useId();
  const selectedGuide = guides.find((guide) => guide.id === selected) ?? guides[0];
  const show = () => {
    setSelected(guides.some((guide) => guide.id === initialGuide) ? initialGuide : (guides[0]?.id ?? "timesheets"));
    setOpen(true);
  };
  const guideTitle = guides.find((guide) => guide.id === initialGuide)?.title ?? "Help & Guides";

  return <>
    {variant === "tile" ? <Button type="button" variant="ghost" onClick={show}
      className="flex h-auto min-h-28 min-w-0 flex-col items-start justify-start gap-2 whitespace-normal rounded-xl border border-border-soft bg-card p-3.5 text-left">
      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-surface-muted"><BookOpen className="h-4 w-4" aria-hidden /></span>
      <span className="min-w-0"><span className="block text-sm font-bold">Help & Guides</span><span className="block text-xs text-muted-foreground">Tips & how-tos</span></span>
    </Button> : variant === "link" ? <button type="button" onClick={show} className="inline-flex min-h-8 items-center gap-1 text-xs font-semibold text-primary underline-offset-4 hover:underline">
      Open {guideTitle} guide<ChevronRight className="size-3.5" aria-hidden />
    </button> : <Button type="button" variant="outline" onClick={show} className="min-h-11 w-full justify-start rounded-xl">
      <BookOpen className="size-4" aria-hidden />Help & Guides
    </Button>}
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent mobileViewportSafe className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Help & Guides</DialogTitle>
          <DialogDescription>Quick guidance for the tools available to you.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 space-y-4 overflow-y-auto pr-1">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Guide topics">
            {guides.map((guide) => <Button key={guide.id} type="button" role="tab" id={`${id}-${guide.id}`} aria-selected={selectedGuide?.id === guide.id}
              aria-controls={`${id}-panel`} variant={selectedGuide?.id === guide.id ? "secondary" : "outline"} size="sm" onClick={() => setSelected(guide.id)}>
              {guide.title}
            </Button>)}
          </div>
          {selectedGuide ? <section role="tabpanel" id={`${id}-panel`} aria-labelledby={`${id}-${selectedGuide.id}`} className="rounded-2xl bg-surface-muted/60 p-4">
            <h3 className="font-bold">{selectedGuide.title}</h3>
            <p className="mt-1 text-sm text-muted-foreground">{selectedGuide.summary}</p>
            <ol className="mt-4 space-y-3">
              {selectedGuide.steps.map((step, index) => <li key={step} className="flex gap-3 text-sm leading-relaxed">
                <span className={cn("flex size-6 shrink-0 items-center justify-center rounded-full bg-secondary text-xs font-bold text-secondary-foreground")}>{index + 1}</span>
                <span>{step}</span>
              </li>)}
            </ol>
          </section> : null}
        </div>
      </DialogContent>
    </Dialog>
  </>;
}
