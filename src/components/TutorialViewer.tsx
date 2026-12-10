import { useEffect, useRef, useState } from "react";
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

const preloaded = new Map<string, HTMLImageElement>();
function preload(src: string, high = false) {
  if (typeof window === "undefined" || preloaded.has(src)) return;
  const img = new Image();
  if (high) (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = "high";
  img.decoding = "async";
  img.src = src;
  preloaded.set(src, img);
}

function TutorialScreenshot({ screenshot, label = "Screenshot", primary = false }: { screenshot: HelpScreenshot; label?: string; primary?: boolean }) {
  return <Dialog>
    <DialogTrigger asChild>
      <button type="button" className={cn("flex max-w-full items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-ring", primary ? "h-full w-full" : "mb-3")} aria-label={`Enlarge ${label.toLowerCase()}: ${screenshot.alt}`}>
        <img src={screenshot.src} alt={screenshot.alt} width={screenshot.width} height={screenshot.height} loading={primary ? "eager" : "lazy"} decoding="async"
          {...(primary ? { fetchPriority: "high" as const } : {})}
          style={{ aspectRatio: `${screenshot.width} / ${screenshot.height}`, ...(screenshot.crop ? { objectPosition: screenshot.crop } : {}) }}
          className={cn("w-auto max-w-full rounded-lg border border-border-soft bg-card object-contain", primary ? "max-h-full" : "max-h-[min(45dvh,24rem)]")} />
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
  const scrollRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0 });
    for (let i = index; i <= index + 2 && i < guide.slides.length; i++) {
      const shot = guide.slides[i]?.screenshot;
      if (shot) preload(shot.src, i === index);
    }
  }, [index, guide.slides]);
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
  return <div className="flex min-h-0 flex-1 flex-col gap-2">
    <DialogHeader className="space-y-0 pr-8 text-left">
      <DialogTitle className="text-base">{guide.title}</DialogTitle>
      <DialogDescription className="sr-only">{guide.summary}</DialogDescription>
    </DialogHeader>
    <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto">
      <section key={index} className={cn("flex min-h-full flex-col items-center gap-2 text-center", current.screenshot && "sm:grid sm:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] sm:items-center sm:gap-5 sm:text-left lg:min-h-0 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:content-center lg:gap-10")} aria-live="polite">
        <div className={cn("flex w-full flex-col items-center", current.screenshot && "sm:order-2 sm:items-start")}>
          {current.screenshot ? null : <span className="my-2 flex size-12 items-center justify-center rounded-2xl bg-surface-muted text-primary"><Icon className="size-6" aria-hidden /></span>}
          <h3 className="text-lg font-bold leading-snug lg:text-xl">{current.heading}</h3>
          <p className="mt-1 max-w-xl text-sm lg:mt-2 lg:text-base leading-relaxed text-muted-foreground">{current.description}</p>
        </div>
        {current.screenshot
          ? <div className="flex h-[min(42dvh,30rem)] w-full shrink-0 items-center justify-center sm:order-1 sm:h-[min(60dvh,34rem)] lg:h-[min(64dvh,38rem)]"><TutorialScreenshot key={current.screenshot.src} screenshot={current.screenshot} primary /></div>
          : null}
        {current.supplementalScreenshots?.length ? <details className="w-full sm:col-span-2">
          <summary className="cursor-pointer text-sm font-semibold">Supporting examples</summary>
          <div className="mt-2 flex flex-col items-center">
            {current.supplementalScreenshots.map(shot => <div key={shot.src}>
              <p className="mb-1 text-sm text-muted-foreground">{shot.width > shot.height && shot.height < 500 ? "Landscape five-day example" : "Supporting reference"}</p>
              <TutorialScreenshot screenshot={shot} label="Supporting example" />
            </div>)}
          </div>
        </details> : null}
        {current.action ? <Button type="button" variant="outline" className="mt-1 whitespace-normal sm:col-span-2 sm:justify-self-center" disabled={current.action === "replay-tour" && !onReplayTour} onClick={() => void runAction(current.action!)}>
          {current.action === "copy-website" ? <><Copy className="size-4" aria-hidden />Copy Website Address</> : <><RotateCcw className="size-4" aria-hidden />Replay App Introduction</>}
        </Button> : null}
      </section>
    </div>
    <div className="shrink-0 space-y-2 border-t border-border-soft pt-2">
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
