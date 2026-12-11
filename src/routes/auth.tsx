import { GuestGetStarted } from "@/components/GuestAccess";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable/index";
import { PASSWORD_HINT, PASSWORD_MIN_LENGTH, validatePassword } from "@/lib/password";
import { isNativeApp, startNativeGoogleSignIn } from "@/lib/native-auth";
import { sanitizeReturnPath } from "@/lib/return-path";
import { PasswordRevealToggle } from "@/components/PasswordRevealToggle";
import { StartupSplash } from "@/components/StartupSplash";
import { peekAppleAvailability, prefetchAppleAvailability } from "@/lib/apple-availability";
import appleSignInLogo from "@/assets/apple-sign-in-logo.svg.asset.json";

const authPageClassName =
  "flex h-[100dvh] flex-col items-center overflow-y-auto bg-background px-4 pt-[max(calc(env(safe-area-inset-top)+1rem),1.5rem)] pb-[max(calc(env(safe-area-inset-bottom)+clamp(7rem,18dvh,10rem)),8rem)] sm:h-auto sm:min-h-screen sm:justify-center sm:overflow-visible sm:py-10";
const authCardClassName =
  "my-auto w-full max-w-sm shrink-0 rounded-3xl border border-border-soft bg-card p-6 shadow-soft";

export const Route = createFileRoute("/auth")({
  ssr: false,
  validateSearch: (
    search: Record<string, unknown>,
  ): { redirect?: string; mode?: "signin" | "signup"; email?: string; from?: "welcome" } => {
    const out: { redirect?: string; mode?: "signin" | "signup"; email?: string; from?: "welcome" } = {};
    if (search["from"] === "welcome") out.from = "welcome";
    const value = search["redirect"];
    if (typeof value === "string") {
      const safe = sanitizeReturnPath(value);
      if (!(safe === "/today" && value !== "/today")) out.redirect = safe;
    }
    const mode = search["mode"];
    if (mode === "signin" || mode === "signup") out.mode = mode;
    const email = search["email"];
    if (typeof email === "string" && email.length <= 320 && email.includes("@")) {
      out.email = email.trim();
    }
    return out;
  },
  head: () => ({
    meta: [
      { title: "Sign in — Family Calendar" },
      {
        name: "description",
        content: "Sign in to your household calendar with email or Google.",
      },
      { property: "og:title", content: "Sign in — Family Calendar" },
      { property: "og:description", content: "Access your household's shared calendar." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const { redirect, mode: initialMode, email: initialEmail, from } = Route.useSearch();
  const navigated = useRef(false);
  const [leaving, setLeaving] = useState(false);
  const goHome = () => {
    // getSession and INITIAL_SESSION/SIGNED_IN can all fire; navigate exactly once.
    if (navigated.current) return;
    navigated.current = true;
    // Cover the form with the startup splash so it never flashes before the destination loads.
    setLeaving(true);
    // Search merging can retain raw values rejected by validateSearch.
    // Revalidate at the navigation boundary, including the default dashboard.
    const destination = sanitizeReturnPath(redirect);
    if (destination === "/today") void navigate({ to: "/today", replace: true });
    else void navigate({ href: destination, replace: true });
  };
  const [mode, setMode] = useState<"signin" | "signup" | "forgot">(initialMode ?? "signin");
  const [email, setEmail] = useState(initialEmail ?? "");
  const [password, setPassword] = useState("");
  const [reveal, setReveal] = useState(false);
  const [busy, setBusy] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [stage, setStage] = useState<"email" | "password" | "google">(
    initialMode === "signup" && initialEmail ? "password" : "email",
  );
  const continueWithEmail = async () => {
    const value = currentEmail().trim();
    if (!value) {
      toast.error("Enter your email");
      return;
    }
    setEmail(value);
    // No account lookup: the next step never reveals whether this email is registered.
    setStage("password");
  };
  const changeEmail = () => {
    setPasswordError(null);
    setPassword("");
    setMode("signin");
    setStage("email");
  };
  const [resetSent, setResetSent] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  // Read live DOM values at submit so autofill/password managers are honored
  // even if no change event reached React.
  const currentEmail = () => emailRef.current?.value ?? email;
  const currentPassword = () => passwordRef.current?.value ?? password;



  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) goHome();
    });
    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      if (session && (event === "SIGNED_IN" || event === "INITIAL_SESSION")) {
        goHome();
      }
    });
    return () => sub.subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [navigate, redirect]);

  const submit = async () => {
    setPasswordError(null);
    const emailValue = currentEmail();
    const passwordValue = currentPassword();
    if (!emailValue.trim() || !passwordValue) {
      toast.error("Enter your email and password");
      return;
    }
    if (mode === "signup") {
      const problem = validatePassword(passwordValue);
      if (problem) {
        toast.error(problem);
        return;
      }
    }
    setBusy(true);
    try {
      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email: emailValue.trim(),
          password: passwordValue,
        });
        if (error) throw error;
        if (!data.session) {
          // No email confirmation step: sign straight in so onboarding continues.
          const { error: signInError } = await supabase.auth.signInWithPassword({
            email: emailValue.trim(),
            password: passwordValue,
          });
          if (signInError) throw signInError;
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({
          email: emailValue.trim(),
          password: passwordValue,
        });
        if (error) {
          if (/invalid login credentials/i.test(error.message)) {
            throw new Error("Incorrect password. Try again or reset your password.");
          }
          throw error;
        }
      }
    } catch (error) {
      const raw = error instanceof Error ? error.message : "Something went wrong";
      // A banned account is one whose deletion is in progress or was blocked.
      const message = /user is banned/i.test(raw)
        ? "This account is being deleted and can't be used right now. Contact info@ourfamilycalendar.com if this is unexpected."
        : raw;
      // Invited (or returning) users who already have an account but landed on
      // the sign-up stage: switch to sign-in instead of showing a raw error.
      if (mode === "signup" && /already (been )?registered|already exists|already in use/i.test(message)) {
        setMode("signin");
        toast.error("You already have an account with this email — sign in instead.");
      } else {
        if (mode === "signin") setPasswordError(message);
        else toast.error(message);
      }
    } finally {
      setBusy(false);
    }
  };

  const sendReset = async () => {
    const emailValue = currentEmail();
    if (!emailValue.trim()) {
      toast.error("Enter your email");
      return;
    }
    setBusy(true);
    try {
      await supabase.auth.resetPasswordForEmail(emailValue.trim(), {
        redirectTo: "https://ourfamilycalendar.com/reset-password",
      });
    } catch {
      // Never reveal whether the address exists.
    } finally {
      setBusy(false);
      setResetSent(true);
    }
  };


  const [appleAvailable, setAppleAvailable] = useState(peekAppleAvailability);
  useEffect(() => {
    if (!isNativeApp()) return;
    let live = true;
    void prefetchAppleAvailability().then((enabled) => { if (live) setAppleAvailable(enabled); });
    return () => { live = false; };
  }, []);
  const appleSignIn = async () => {
    setBusy(true);
    try {
      const { startNativeAppleSignIn, retryNativeAppleAuthorization } = await import("@/lib/native-apple-auth");
      const result = await startNativeAppleSignIn();
      if (result === "authorization_required") {
        const offerRetry = () => toast.warning("You're signed in. Apple needs a fresh authorization to finish saving your connection.", {
          duration: Infinity,
          action: { label: "Retry Apple", onClick: async () => {
            try {
              if (await retryNativeAppleAuthorization()) toast.success("Apple authorization saved.");
              else offerRetry();
            } catch { offerRetry(); }
          } },
        });
        offerRetry();
      }
      if (result !== "canceled") goHome();
    } catch {
      toast.error("Apple sign-in failed");
    } finally {
      setBusy(false);
    }
  };

  const googleSignIn = async () => {
    if (isNativeApp()) {
      // iOS shell: Google blocks embedded web views; sign in via the system browser.
      await startNativeGoogleSignIn().catch(() => toast.error("Google sign-in failed"));
      return;
    }
    const result = await lovable.auth.signInWithOAuth("google", {
      redirect_uri: redirect
        ? `${window.location.origin}/auth?redirect=${encodeURIComponent(redirect)}`
        : window.location.origin,
    });
    if (result.error) {
      toast.error("Google sign-in failed");
      return;
    }
    if (result.redirected) return;
    goHome();
  };

  const welcomeBack = isNativeApp() && from === "welcome" ? (
    <div className="w-full max-w-sm shrink-0 pb-2">
      <Button asChild variant="ghost" size="icon" className="h-11 w-11 rounded-full text-primary" disabled={busy}>
        <Link to="/" replace search={{}} aria-label="Back to welcome" title="Back to welcome" aria-disabled={busy} onClick={(event) => { if (busy) event.preventDefault(); }}>
          <ArrowLeft aria-hidden />
        </Link>
      </Button>
    </div>
  ) : null;

  if (mode === "forgot") {
    return (
      <div className={authPageClassName}>
        {welcomeBack}
        <div className={authCardClassName}>
          <h1 className="font-display text-2xl font-bold">Reset your password</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {resetSent
              ? "If an account exists for that email, we sent a password reset link."
              : "Enter your email and we'll send you a reset link."}
          </p>

          {!resetSent ? (
            <div className="mt-5 space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="reset-email">Email</Label>
                <Input
                  ref={emailRef}
                  id="reset-email"
                  name="email"
                  data-testid="reset-email"
                  type="email"
                  autoComplete="email"
                  defaultValue={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="h-11 rounded-xl"
                />
              </div>
              <Button
                className="h-11 w-full rounded-full font-bold"
                onClick={sendReset}
                disabled={busy}
                type="button"
              >
                Send reset link
              </Button>
            </div>
          ) : null}

          <button
            type="button"
            className="mt-5 w-full text-sm font-semibold text-muted-foreground hover:text-foreground"
            onClick={() => {
              setResetSent(false);
              setMode("signin");
            }}
          >
            Back to sign in
          </button>
        </div>
      </div>
    );
  }

  if (leaving) return <StartupSplash className="auth-startup" />;
  return (
    <div className={authPageClassName}>
      {welcomeBack}
      <div className={authCardClassName}>
        <h1 className="font-display text-2xl font-bold">
          {stage === "email"
            ? "Welcome"
            : stage === "google"
              ? "Sign in with Google"
              : mode === "signin"
                ? "Welcome back"
                : "Create your account"}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {stage === "email"
            ? "Enter your email to sign in or create an account."
            : stage === "google"
              ? "This account signs in with Google."
              : mode === "signin"
                ? "Enter your password to see your household calendar."
                : "Choose a password to create your account."}
        </p>

        {stage === "email" ? (
          <form
            className="mt-5 space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              void continueWithEmail();
            }}
          >
            <div className="space-y-1.5">
              <Label htmlFor="auth-email">Email</Label>
              <Input
                ref={emailRef}
                id="auth-email"
                name="email"
                data-testid="auth-email"
                type="email"
                autoComplete="email"
                defaultValue={email}
                onChange={(e) => setEmail(e.target.value)}
                className="h-11 rounded-xl"
              />
            </div>
            <Button className="h-11 w-full rounded-full font-bold" disabled={busy} type="submit">
              Continue
            </Button>
          </form>
        ) : (
          <div className="mt-5 flex items-center justify-between gap-2 rounded-xl border border-border-soft px-3 py-2 text-sm">
            <span className="truncate font-semibold">{email}</span>
            <button
              type="button"
              className="shrink-0 text-xs font-semibold text-muted-foreground hover:text-foreground"
              onClick={changeEmail}
            >
              Change
            </button>
          </div>
        )}

        {stage === "password" ? (
        <form
          className="mt-3 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <input ref={emailRef} type="email" name="email" autoComplete="username" value={email} readOnly hidden />
          {passwordError ? <p id="auth-password-error" role="alert" className="text-sm text-destructive">{passwordError}</p> : null}
          <div className="space-y-1.5">
            <Label htmlFor="auth-password">Password</Label>
            <div className="relative">
              <Input
                ref={passwordRef}
                id="auth-password"
                name="password"
                data-testid="auth-password"
                type={reveal ? "text" : "password"}
                minLength={PASSWORD_MIN_LENGTH}
                autoComplete={mode === "signin" ? "current-password" : "new-password"}
                aria-invalid={!!passwordError}
                aria-describedby={passwordError ? "auth-password-error" : undefined}
                defaultValue={password}
                onChange={(e) => { setPassword(e.target.value); setPasswordError(null); }}
                className="h-11 rounded-xl pr-11"
              />
              <PasswordRevealToggle revealed={reveal} onToggle={() => setReveal((v) => !v)} />
            </div>
            {mode === "signup" ? (
              <p className="text-xs text-muted-foreground">{PASSWORD_HINT}</p>
            ) : null}
          </div>
          {mode === "signin" ? (
            <button
              type="button"
              className="w-full text-right text-xs font-semibold text-muted-foreground hover:text-foreground"
              onClick={() => {
                setPasswordError(null);
                setResetSent(false);
                setMode("forgot");
              }}
            >
              Forgot password?
            </button>
          ) : null}
          <Button
            className="h-11 w-full rounded-full font-bold"
            disabled={busy}
            type="submit"
          >
            {mode === "signin" ? "Sign in" : "Create account"}
          </Button>
          <button
            type="button"
            className="w-full text-center text-xs font-semibold text-muted-foreground hover:text-foreground"
            onClick={() => {
              setPasswordError(null);
              setMode(mode === "signin" ? "signup" : "signin");
            }}
          >
            {mode === "signin" ? "New here? Create an account" : "Already have an account? Sign in"}
          </button>
        </form>
        ) : null}

        {stage !== "google" ? (
          <div className="my-4 flex items-center gap-3 text-xs font-semibold text-muted-foreground">
            <span className="h-px flex-1 bg-border-soft" />
            or
            <span className="h-px flex-1 bg-border-soft" />
          </div>
        ) : null}

        <Button
          className="h-11 w-full rounded-full font-bold"
          onClick={googleSignIn}
          type="button"
          variant={stage === "google" ? "default" : "outline"}
        >
          Continue with Google
        </Button>

        {appleAvailable && stage !== "google" ? (
          <Button
            className="mt-3 h-11 w-full gap-0 overflow-hidden rounded-full border-black bg-white px-0 font-sans text-sm font-semibold leading-none text-black hover:bg-white hover:text-black"
            disabled={busy}
            onClick={appleSignIn}
            type="button"
            variant="outline"
          >
            <img alt="" aria-hidden="true" className="-mr-1 block h-[34px] w-auto shrink-0 object-contain" src={appleSignInLogo.url} />
            <span className="pr-3">Continue with Apple</span>
          </Button>
        ) : null}

        {stage !== "google" ? <GuestGetStarted /> : null}

        {stage !== "email" ? (
        <button
          type="button"
          className="mt-5 w-full text-sm font-semibold text-muted-foreground hover:text-foreground"
          onClick={changeEmail}
        >
          Use a different email
        </button>
        ) : null}
      </div>
    </div>
  );

}
