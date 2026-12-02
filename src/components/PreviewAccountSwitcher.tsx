import { useEffect, useState } from "react";
import { Users } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isPreviewHost } from "@/lib/preview-host";

// Example accounts exist only in draft databases; they do not exist in the live app.
const ACCOUNTS = [
  { label: "Maya — independent babysitter", email: "maya.sitter@example.com", password: "PreviewSitter2026!" },
  { label: "Daniel — family owner", email: "demo@example.com", password: "QFAX5TCZ254JJN53TABON2TZY3aA1!" },
  { label: "Viktor — connected caregiver", email: "viktor@example.com", password: "QFAX5TCZ254JJN53TABON2TZY3aA1!" },
];

export function PreviewAccountSwitcher() {
  const [show, setShow] = useState(false);
  const [current, setCurrent] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isPreviewHost(window.location.hostname)) return;
    setShow(true);
    void supabase.auth.getSession().then(({ data }) => setCurrent(data.session?.user.email ?? null));
  }, []);

  if (!show) return null;

  const switchTo = async (a: (typeof ACCOUNTS)[number]) => {
    setBusy(a.email);
    setError(null);
    await supabase.auth.signOut({ scope: "local" });
    const { error: err } = await supabase.auth.signInWithPassword({ email: a.email, password: a.password });
    if (err) {
      setBusy(null);
      setError("Couldn't sign in to that example account in this preview.");
      return;
    }
    window.location.assign("/");
  };

  return (
    <div className="fixed bottom-3 left-3 z-[9999] pb-[env(safe-area-inset-bottom)]">
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label="Switch example account (Preview only)"
            className="flex h-9 w-9 items-center justify-center rounded-full border bg-background/90 text-foreground shadow-md backdrop-blur"
          >
            <Users className="h-4 w-4" />
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" className="w-72 p-2">
          <p className="px-2 pb-2 text-xs text-muted-foreground">Preview only · switch example account</p>
          {ACCOUNTS.map((a) => (
            <button
              key={a.email}
              type="button"
              disabled={busy !== null}
              onClick={() => void switchTo(a)}
              className="flex w-full flex-col items-start rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted disabled:opacity-60"
            >
              <span className="font-medium">
                {a.label}
                {current === a.email ? " ✓" : ""}
              </span>
              <span className="text-xs text-muted-foreground">{busy === a.email ? "Switching…" : a.email}</span>
            </button>
          ))}
          {error ? <p className="px-2 pt-1 text-xs text-destructive">{error}</p> : null}
        </PopoverContent>
      </Popover>
    </div>
  );
}
