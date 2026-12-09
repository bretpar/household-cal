import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { ShieldAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { getGuestOnboardingAvailability, getMyAccountVerification } from "@/lib/guest-access.functions";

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

/** Settings: server-decided verification status for guest accounts. */
export function AccountVerificationStatus() {
  const verification = useServerFn(getMyAccountVerification);
  const { data } = useQuery({ queryKey: ["account-verification"], queryFn: () => verification() });
  if (!data || data.verified) return null;
  return (
    <div className="space-y-3 rounded-2xl border border-border-soft p-4">
      <div className="flex items-start gap-3">
        <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-bold">Unverified account</p>
          <p className="text-sm text-muted-foreground">
            Add an email address to keep access to your household if you sign out or change devices. Invitations, shared calendars, Google Calendar, Timesheets and email summaries unlock after you secure your account.
          </p>
        </div>
      </div>
      <Button type="button" className="h-11 w-full rounded-full font-bold" disabled>
        Secure My Account (coming soon)
      </Button>
    </div>
  );
}
