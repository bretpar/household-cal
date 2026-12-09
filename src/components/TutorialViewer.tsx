import { useState } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, Check, ClipboardCheck, Copy, Edit3, Heart, Home, Monitor, Repeat, RotateCcw, Settings, ShieldCheck, UserRound, SlidersHorizontal, Sparkles, Users } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import type { HelpGuide, TutorialAction, TutorialIcon } from "@/lib/help-guides";
import type { HelpScreenshot } from "@/lib/help-screenshots";
import { cn } from "@/lib/utils";

const icons = {
  home: Home,
  calendar: CalendarDays,
  activities: Sparkles,
  settings: Settings,
  repeat: Repeat,
  builder: Monitor,
  caregivers: Users,
  timesheets: ClipboardCheck,
  edit: Edit3,
  review: SlidersHorizontal,
  sync: RotateCcw,
  templates: Heart,
  shield: ShieldCheck,
  send: ArrowRight,
  family: UserRound,
} satisfies Record<TutorialIcon, typeof Home>;

export const tutorialIcons = icons;

function TutorialScreenshot({ screenshot, label = "Screenshot" }: { screenshot: HelpScreenshot; label?: string }) {
  return <Dialog>
    <DialogTrigger asChild>
      <button type="button" className="mb-4 max-w-full rounded-xl focus-visible:outline-2 focus-visible:outline-ring" aria-label={`Enlarge ${label.toLowerCase()}: ${screenshot.alt}`}>
        <img src={screenshot.src} alt={screenshot.alt} width={screenshot.width} height={screenshot.height} loading="lazy" decoding="async"
          style={screenshot.crop ? { objectPosition: screenshot.crop } : undefined}
          className="max-h-[min(55dvh,26rem)] w-auto max-w-full rounded-xl border border-border-soft bg-card object-contain shadow-soft" />
      </button>
    </DialogTrigger>
    <DialogContent mobileViewportSafe className="max-h-[90dvh] overflow-y-auto sm:max-w-[min(94vw,80rem)]">
      <DialogHeader><DialogTitle>{label}</DialogTitle><DialogDescription>{screenshot.alt}</DialogDescription></DialogHeader>
      <img src={screenshot.src} alt={screenshot.alt} width={screenshot.width} height={screenshot.height} decoding="async"
        style={screenshot.crop ? { objectPosition: screenshot.crop } : undefined}
        className="mx-auto max-h-[75dvh] w-auto max-w-full object-contain" />
    </DialogContent>
  </Dialog>;
}

export function TutorialViewer({ guide, onClose, onFinished, onReplayTour }: {
  guide: HelpGuide;
  onClose: () => void;
  onFinished: () => void;
  onReplayTour?: (() => void) | null;
}) {
  const [index, setIndex] = useState(0);
  const current = guide.slides[index] ?? guide.slides[0];
  if (!current) return null;
  const Icon = icons[current.icon];
  const last = index === guide.slides.length - 1;
  const runAction = async (action: TutorialAction) => {
    if (action === "replay-tour") {
      onReplayTour?.();
      return;
    }
    try {
      await navigator.clipboard.writeText("www.ourfamilycalendar.com");
      toast.success("Website address copied");
    } catch {
      toast.error("Could not copy the address. www.ourfamilycalendar.com");
    }
  };
  return <div className="flex min-h-0 flex-1 flex-col gap-4">
    <DialogHeader>
      <DialogTitle>{guide.title}</DialogTitle>
      <DialogDescription>{guide.summary}</DialogDescription>
    </DialogHeader>
    <div className="min-h-0 flex-1 overflow-y-auto pr-1">
      <section className="flex min-h-64 flex-col items-center justify-center rounded-2xl bg-surface-muted/60 px-4 py-5 text-center sm:px-5" aria-live="polite">
        {current.screenshot
          ? <TutorialScreenshot key={current.screenshot.src} screenshot={current.screenshot} />
          : <span className="mb-4 flex size-12 items-center justify-center rounded-2xl bg-card text-primary shadow-soft"><Icon className="size-6" aria-hidden /></span>}
        <h3 className="text-xl font-bold">{current.heading}</h3>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">{current.description}</p>
        {current.supplementalScreenshots?.length ? <details className="mt-4 w-full">
          <summary className="cursor-pointer text-sm font-semibold">Supporting examples</summary>
          <div className="mt-3 flex flex-col items-center">
            {current.supplementalScreenshots.map(shot => <div key={shot.src}>
              <p className="mb-2 text-sm text-muted-foreground">{shot.width > shot.height && shot.height < 500 ? "Landscape five-day example" : "Supporting reference"}</p>
              <TutorialScreenshot screenshot={shot} label="Supporting example" />
            </div>)}
          </div>
        </details> : null}
        {current.action ? <Button type="button" variant="outline" className="mt-5 whitespace-normal" disabled={current.action === "replay-tour" && !onReplayTour} onClick={() => void runAction(current.action!)}>
          {current.action === "copy-website" ? <><Copy className="size-4" aria-hidden />Copy Website Address</> : <><RotateCcw className="size-4" aria-hidden />Replay App Introduction</>}
        </Button> : null}
      </section>
    </div>
    <div className="shrink-0 space-y-3">
      <div className="flex items-center justify-center gap-3">
        <span className="text-xs font-semibold text-muted-foreground">{index + 1} of {guide.slides.length}</span>
        <div className="flex items-center gap-1.5" aria-label={`Slide ${index + 1} of ${guide.slides.length}`}>
          {guide.slides.map((item, dot) => <span key={`${item.heading}-${dot}`} aria-current={dot === index ? "step" : undefined} className={cn("size-1.5 rounded-full bg-border", dot === index && "w-4 bg-primary")} />)}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>Close</Button>
        <div className="flex gap-1">
          <Button type="button" variant="ghost" size="sm" disabled={index === 0} onClick={() => setIndex(value => Math.max(0, value - 1))}><ArrowLeft />Back</Button>
          <Button type="button" size="sm" onClick={() => {
            if (last) { setIndex(0); onFinished(); }
            else setIndex(value => Math.min(guide.slides.length - 1, value + 1));
          }}>{last ? <>Done<Check /></> : <>Next<ArrowRight /></>}</Button>
        </div>
      </div>
    </div>
  </div>;
}
