import { useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ShieldAlert } from "lucide-react";
import * as React from "react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { supabase } from "@/integrations/supabase/client";
import {
  cancelAccountVerification,
  finalizeAccountVerification,
  getGuestOnboardingAvailability,
  getMyAccountVerification,
  proveAccountEmail,
  startAccountVerification,
} from "@/lib/guest-access.functions";

export const GUEST_SIGN_OUT_WARNING =
  "This account isn't secured with an email address. If you sign out, you may permanently lose access to your household and calendar. Sign out anyway?";

type Turnstile = { render: (el: HTMLElement, opts: Record<string, unknown>) => string };

/** "Get Started" without email/password. Renders nothing while the server gate is off. */
export function GuestGetStarted({ disabled }: { disabled?: boolean }) {
  const availability = useServerFn(getGuestOnboardingAvailability);
  const { data } = useQuery({ queryKey: ["guest-onboarding-availability"], queryFn: () => availability(), staleTime: 300_000 });
  const box = useRef<HTMLDivElement>(null);
  const [token, setToken] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const siteKey = data?.enabled ? data.captchaSiteKey : null;

  useEffect(() => {
    if (!siteKey || !box.current) return;
    const el = box.current;
    const mount = () => (window as unknown as { turnstile?: Turnstile }).turnstile?.render(el, {
      sitekey: siteKey, callback: (t: string) => setToken(t), "expired-callback": () => setToken(null),
    });
    if ((window as unknown as { turnstile?: Turnstile }).turnstile) { mount(); return; }
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true; s.onload = () => mount();
    document.head.appendChild(s);
  }, [siteKey]);

  if (!siteKey) return null;
  const start = async () => {
    if (!token) return;
    setBusy(true);
    const { error } = await supabase.auth.signInAnonymously({ options: { captchaToken: token } });
    setBusy(false);
    if (error) { setToken(null); toast.error("Couldn't start right now. Please try again."); }
  };
  return (
    <div className="mt-3 space-y-2">
      <div ref={box} />
      <Button type="button" variant="ghost" className="h-11 w-full rounded-full font-bold" disabled={disabled || busy || !token} onClick={start}>
        {busy ? "Starting…" : "Get Started without an account"}
      </Button>
    </div>
  );
}

const ACCOUNT_VERIFICATION_KEY = ["account-verification"] as const;

/** Browser-only warm-up from Settings loaders; restricted UI still waits for the answer. */
export function prefetchAccountVerification(queryClient: QueryClient) {
  if (typeof window === "undefined") return;
  void queryClient.prefetchQuery({ queryKey: ACCOUNT_VERIFICATION_KEY, queryFn: () => getMyAccountVerification(), staleTime: 60_000 });
}

export function useAccountVerification() {
  const verification = useServerFn(getMyAccountVerification);
  return useQuery({ queryKey: ACCOUNT_VERIFICATION_KEY, queryFn: () => verification(), staleTime: 60_000 });
}

/** Holds a collapsed section's height while guest status resolves. */
export function SectionPlaceholder() {
  return <div className="min-h-16 animate-pulse rounded-2xl border border-border-soft bg-card" aria-hidden />;
}

/** True only once the server confirmed the account is verified; hides restricted UI meanwhile. */
export function useIsGuestAccount(): boolean | undefined {
  const { data } = useAccountVerification();
  return data ? !data.verified : undefined;
}

/** Renders children only for verified accounts (restricted features stay hidden for guests). */
export function VerifiedOnly({ children }: { children: React.ReactNode }) {
  const guest = useIsGuestAccount();
  return guest === false ? <>{children}</> : null;
}

const errorOf = (r: unknown) => (r && typeof r === "object" && "error" in r ? String((r as { error: string }).error) : null);

/** Settings: Unverified status and the Secure My Account flow. */
export function AccountVerificationStatus() {
  const { data } = useAccountVerification();
  const [open, setOpen] = useState(false);
  if (!data || data.verified) return null;
  return (
    <div className="space-y-3 rounded-2xl border border-border-soft bg-card p-4">
      <div className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-bold">Unverified account</p>
          <p className="text-sm text-muted-foreground">
            Add and confirm an email address to keep access to your household if you sign out or change devices. Invitations, shared calendars, Google Calendar, Timesheets and email summaries unlock after you secure your account.
          </p>
        </div>
      </div>
      <Button type="button" className="h-11 w-full rounded-full font-bold" onClick={() => setOpen(true)}>
        Secure My Account
      </Button>
      <SecureAccountDialog open={open} onOpenChange={setOpen} initialEmail={data.pendingEmail ?? data.provedEmail ?? ""} resumeProved={!!data.provedEmail} />
    </div>
  );
}

type Step = "email" | "code" | "confirming" | "password" | "done";

export function SecureAccountDialog({ open, onOpenChange, initialEmail = "", resumeProved = false, linkToken }: {
  open: boolean; onOpenChange: (o: boolean) => void; initialEmail?: string; resumeProved?: boolean; linkToken?: string | undefined;
}) {
  const queryClient = useQueryClient();
  const start = useServerFn(startAccountVerification);
  const prove = useServerFn(proveAccountEmail);
  const finalize = useServerFn(finalizeAccountVerification);
  const cancel = useServerFn(cancelAccountVerification);
  const [step, setStep] = useState<Step>(resumeProved ? "confirming" : initialEmail ? "code" : "email");
  const [email, setEmail] = useState(initialEmail);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const linkUsed = useRef(false);

  const refresh = () => queryClient.invalidateQueries({ queryKey: ["account-verification"] });

  const attach = async (provedEmail: string) => {
    setStep("confirming");
    const { error: updateError } = await supabase.auth.updateUser(
      { email: provedEmail },
      { emailRedirectTo: `${window.location.origin}/secure-account` },
    );
    if (updateError) {
      await cancel();
      setStep("email");
      const duplicate = /already|exists|registered/i.test(updateError.message) || (updateError as { code?: string }).code === "email_exists";
      setError(duplicate
        ? "That email already belongs to another Our Family Calendar account. Use a different email. Your guest household is unchanged."
        : "Couldn't add that email. Please try again.");
      return;
    }
    await check();
  };

  const check = async () => {
    await supabase.auth.refreshSession().catch(() => {});
    const result = await finalize();
    const message = errorOf(result);
    if (message) { setError(message); setStep("email"); return; }
    const r = result as { verified: boolean; awaitingConfirmation: boolean };
    if (r.verified) { await supabase.auth.refreshSession().catch(() => {}); await refresh(); setStep("password"); return; }
    setNotice(r.awaitingConfirmation
      ? "One more step: open the confirmation link we just emailed, then come back and tap Check again."
      : "Your email isn't confirmed yet. Tap Check again in a moment.");
  };

  useEffect(() => {
    if (!open || !linkToken || linkUsed.current) return;
    linkUsed.current = true;
    void (async () => {
      setBusy(true);
      const result = await prove({ data: { token: linkToken } });
      const message = errorOf(result);
      if (message) { setError(message); setStep("email"); }
      else await attach((result as { email: string }).email);
      setBusy(false);
    })();
  }, [open, linkToken]);

  const act = (fn: () => Promise<void>) => async () => { setBusy(true); setError(null); setNotice(null); try { await fn(); } finally { setBusy(false); } };

  const sendCode = act(async () => {
    const result = await start({ data: { email } });
    const message = errorOf(result);
    if (message) { setError(message); return; }
    setEmail((result as { email: string }).email);
    setCode("");
    setStep("code");
    setNotice("We sent a six-digit code. It expires in 15 minutes.");
  });
  const verifyCode = act(async () => {
    const result = await prove({ data: { code } });
    const message = errorOf(result);
    if (message) { setError(message); return; }
    await attach((result as { email: string }).email);
  });
  const savePassword = act(async () => {
    if (password.length < 6) { setError("Use at least 6 characters."); return; }
    const { error: pwError } = await supabase.auth.updateUser({ password });
    if (pwError) { setError("Couldn't save your password. Please try again."); return; }
    setStep("done");
  });
  const cancelFlow = act(async () => { await cancel(); await refresh(); setStep("email"); setCode(""); onOpenChange(false); });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{step === "password" || step === "done" ? "Your account is secured" : "Secure My Account"}</DialogTitle>
          <DialogDescription>
            {step === "email" && "Add an email address you can open. Your household, calendars and events stay exactly as they are."}
            {step === "code" && `Enter the six-digit code we emailed to ${email}, or open the link in that email.`}
            {step === "confirming" && "Finishing up…"}
            {step === "password" && "Create a password so you can sign in on any device."}
            {step === "done" && "All set. Your account is verified and your password is saved."}
          </DialogDescription>
        </DialogHeader>

        {step === "email" ? (
          <Input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" aria-label="Email address" className="h-11" />
        ) : null}
        {step === "code" ? (
          <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} placeholder="123456" aria-label="Six-digit code" className="h-11 text-center text-lg tracking-[0.4em]" />
        ) : null}
        {step === "password" ? (
          <Input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="New password" aria-label="New password" className="h-11" />
        ) : null}

        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}

        <DialogFooter className="flex-col gap-2 sm:flex-col">
          {step === "email" ? <Button className="h-11 w-full rounded-full font-bold" disabled={busy || !email} onClick={sendCode}>{busy ? "Sending…" : "Send code"}</Button> : null}
          {step === "code" ? (
            <>
              <Button className="h-11 w-full rounded-full font-bold" disabled={busy || code.length !== 6} onClick={verifyCode}>{busy ? "Checking…" : "Verify"}</Button>
              <Button variant="outline" className="h-11 w-full rounded-full" disabled={busy} onClick={sendCode}>Resend code</Button>
              <Button variant="ghost" className="h-11 w-full rounded-full" disabled={busy} onClick={() => { setStep("email"); setError(null); setNotice(null); }}>Use a different email</Button>
            </>
          ) : null}
          {step === "confirming" ? <Button className="h-11 w-full rounded-full font-bold" disabled={busy} onClick={act(check)}>Check again</Button> : null}
          {step === "password" ? (
            <>
              <Button className="h-11 w-full rounded-full font-bold" disabled={busy || !password} onClick={savePassword}>{busy ? "Saving…" : "Save password"}</Button>
              <Button variant="ghost" className="h-11 w-full rounded-full" onClick={() => onOpenChange(false)}>Skip for now</Button>
            </>
          ) : null}
          {step === "done" ? <Button className="h-11 w-full rounded-full font-bold" onClick={() => onOpenChange(false)}>Done</Button> : null}
          {step === "email" || step === "code" || step === "confirming" ? (
            <div className="grid w-full grid-cols-2 gap-2">
              <Button variant="ghost" className="h-11 rounded-full" disabled={busy} onClick={() => onOpenChange(false)}>Verify later</Button>
              <Button variant="ghost" className="h-11 rounded-full text-destructive" disabled={busy} onClick={cancelFlow}>Cancel</Button>
            </div>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
