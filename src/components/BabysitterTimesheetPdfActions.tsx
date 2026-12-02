import { useEffect, useState } from "react";
import { Download, Mail, MoreHorizontal, Share } from "lucide-react";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { summaryAction, summarySecondaryAction } from "@/components/BabysitterTimesheetPresentation";
import { buildTimesheetPdf, pdfFileName, timesheetShareMessage, timesheetShareSubject, type TimesheetDoc } from "@/lib/caregiver-timesheet-pdf";
import { canShareNativeFile, canShareWebFile, shareNativePdf } from "@/lib/native-file-share";

/** Presentation-only export: the caller provides its already-authorized, saved rows. */
export function BabysitterTimesheetPdfActions({ doc, statusKey, scopeKey, disabled = false, email = "", emailAction = false, plain = false }: {
  doc: TimesheetDoc | null; statusKey: string; scopeKey: string; disabled?: boolean; email?: string;
  /** Independent contacts: show a primary "Email timesheet" draft action. */ emailAction?: boolean;
  /** Light surfaces (Timesheet Review footer) use standard button styles. */ plain?: boolean;
}) {
  const [native, setNative] = useState(false);
  const [webShare, setWebShare] = useState(false);
  const [sharing, setSharing] = useState<string | null>(null);
  const [nativeSaveOpened, setNativeSaveOpened] = useState(false);
  const [ready, setReady] = useState<{ doc: TimesheetDoc; statusKey: string; scopeKey: string; file: File } | null>(null);
  const [failedPreparation, setFailedPreparation] = useState(false);
  const [retry, setRetry] = useState(0);
  const prepared = ready?.doc === doc && ready.statusKey === statusKey && ready.scopeKey === scopeKey ? ready.file : null;
  useEffect(() => { setNative(canShareNativeFile()); setWebShare(!canShareNativeFile() && canShareWebFile()); }, []);
  useEffect(() => { setSharing(null); }, [scopeKey]);
  useEffect(() => {
    setReady(null); setFailedPreparation(false);
    if (!webShare || !doc) return;
    let live = true;
    const timer = setTimeout(() => {
      void buildTimesheetPdf(doc).then(pdf => {
        if (live) setReady({ doc, statusKey, scopeKey, file: new File([pdf.output("blob")], pdfFileName(doc), { type: "application/pdf" }) });
      }).catch(() => { if (live) setFailedPreparation(true); });
    }, 300);
    return () => { live = false; clearTimeout(timer); };
  }, [doc, statusKey, scopeKey, webShare, retry]);
  const download = async () => {
    if (!doc || disabled) return false;
    try {
      const pdf = await buildTimesheetPdf(doc);
      if (native) {
        // Save to Files through the existing system sheet, not an inaccessible app-private directory.
        await shareNativePdf(pdf.output("datauristring").split(",")[1] ?? "", pdfFileName(doc), "Save PDF");
      } else pdf.save(pdfFileName(doc));
      return true;
    } catch (e) { toast.error(e instanceof Error ? e.message : "Could not download the PDF"); return false; }
  };
  const failure = (e: unknown) => {
    if ((e as DOMException)?.name === "AbortError" || /cancel/i.test(e instanceof Error ? e.message : String(e))) return;
    if ((e as DOMException)?.name === "NotAllowedError") { toast("PDF is ready. Tap Share PDF again to open the share sheet."); return; }
    toast.error(e instanceof Error ? e.message : "Could not share the PDF");
  };
  const share = () => {
    if (!doc || disabled) return;
    if (native) {
      void buildTimesheetPdf(doc).then(pdf => shareNativePdf(pdf.output("datauristring").split(",")[1] ?? "", pdfFileName(doc), timesheetShareSubject(doc), timesheetShareMessage(doc))).catch(failure);
    } else if (prepared) {
      // Invoke synchronously from the tap; never rebuild the file here.
      try { void navigator.share({ files: [prepared], title: timesheetShareSubject(doc), text: timesheetShareMessage(doc) }).catch(failure); } catch (e) { failure(e); }
    }
  };
  return <>
    {emailAction && <Button disabled={!doc || disabled} className={plain ? "min-h-11 w-full rounded-full" : summaryAction} onClick={() => setSharing(email)}><Mail className="size-4 shrink-0" />Review & send timesheet</Button>}
    <DropdownMenu>
      <DropdownMenuTrigger asChild><Button variant={plain ? "outline" : "ghost"} disabled={!doc || disabled} className={plain ? "min-h-11 w-full gap-1 rounded-full" : summarySecondaryAction}><MoreHorizontal className="size-4 shrink-0" />More options</Button></DropdownMenuTrigger>
      <DropdownMenuContent align="center">
        <DropdownMenuItem onSelect={() => void download()}><Download className="size-4" />Download PDF</DropdownMenuItem>
        {native || webShare ? <DropdownMenuItem disabled={!native && !prepared} onSelect={share}><Share className="size-4" />Share PDF</DropdownMenuItem>
          : emailAction ? null : <DropdownMenuItem onSelect={() => setSharing(email)}><Mail className="size-4" />Email PDF</DropdownMenuItem>}
      </DropdownMenuContent>
    </DropdownMenu>
    {failedPreparation && <Button variant="ghost" className={plain ? "w-full" : "w-full text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground"} onClick={() => setRetry(n => n + 1)}>Retry preparing PDF</Button>}
    <Dialog open={sharing !== null} onOpenChange={open => { if (!open) { setSharing(null); setNativeSaveOpened(false); } }}>
      <DialogContent className="sm:max-w-md" onOpenAutoFocus={e => e.preventDefault()}><DialogHeader><DialogTitle>{emailAction ? "Review & send timesheet" : "Email PDF"}</DialogTitle><DialogDescription>We'll save the PDF and open a draft in your email app. Email drafts can't attach files automatically, so attach the saved PDF yourself. Nothing is sent until you press Send in your email app.</DialogDescription></DialogHeader>
        {doc && sharing !== null && <form className="space-y-4" onSubmit={async e => {
          e.preventDefault();
          // Native share can't tell saving from cancelling, so the email draft is a separate user-controlled step.
          if (native && !nativeSaveOpened) { if (await download()) setNativeSaveOpened(true); return; }
          if (!native && !await download()) return;
          window.location.href = `mailto:${encodeURIComponent(sharing.trim())}?subject=${encodeURIComponent(timesheetShareSubject(doc))}&body=${encodeURIComponent(timesheetShareMessage(doc))}`;
          setSharing(null); setNativeSaveOpened(false);
          toast("Opening your email app. Attach the PDF and press Send there.", { duration: 6000 });
        }}><div className="space-y-1"><Label htmlFor="timesheet-share-email">Send to</Label><Input id="timesheet-share-email" type="email" required placeholder="name@example.com" value={sharing} onChange={e => setSharing(e.target.value)} /></div>
          {native && <p className="text-sm text-muted-foreground">{nativeSaveOpened ? <>If you chose <strong>Save to Files</strong>, continue to your email draft. If you cancelled, save the PDF again first.</> : <>First, tap below and choose <strong>Save to Files</strong> in the share sheet.</>}</p>}
          <Button type="submit" className="w-full" disabled={disabled}>{native ? (nativeSaveOpened ? "Continue to email draft" : "Save PDF to Files") : "Save PDF and open email draft"}</Button>
          {native && nativeSaveOpened && <Button type="button" variant="outline" className="w-full" disabled={disabled} onClick={() => void download()}>Save PDF again</Button>}
          <p className="text-xs text-muted-foreground">Attach {pdfFileName(doc)} from {native ? "Files" : "Downloads"} before sending.{!email ? " This family has no saved email, so enter a recipient." : ""}</p></form>}
      </DialogContent>
    </Dialog>
  </>;
}