import type { ReactNode } from "react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";

/** Shared Timesheet Review shell: near-full-height bottom sheet on phones, centered modal on larger screens.
 *  Only the body scrolls; callers supply their own role-gated actions in the footer. */
export function TimesheetReviewModal({ open, onOpenChange, title, period, status, note, footer, children }: {
  open: boolean; onOpenChange: (open: boolean) => void; title: string; period: string; status?: string;
  note?: ReactNode; footer?: ReactNode; children: ReactNode;
}) {
  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent mobileViewportSafe onOpenAutoFocus={e => e.preventDefault()}
      className="flex max-h-[92dvh] flex-col gap-0 overflow-hidden p-0 max-sm:h-[92dvh] sm:max-w-2xl">
      <DialogHeader className="shrink-0 space-y-1 border-b border-border-soft px-4 pb-3 pt-4 pr-12 text-left sm:px-6">
        <DialogTitle className="break-words">{title}</DialogTitle>
        <DialogDescription className="flex flex-wrap items-center gap-2 tabular-nums">
          <span>{period}</span>
          {status && <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-semibold text-secondary-foreground">{status}</span>}
        </DialogDescription>
      </DialogHeader>
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6">{children}</div>
      {(note || footer) && <div className="shrink-0 space-y-2 border-t border-border-soft bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
        {note && <p role="status" className="text-center text-xs text-muted-foreground">{note}</p>}
        {footer}
      </div>}
    </DialogContent>
  </Dialog>;
}
