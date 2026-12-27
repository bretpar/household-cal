import { useEffect, useState, useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase/client";
import { getVerifiedMembership, subscribeVerifiedMembership } from "@/lib/auth-guard";

/** Presentation only: never retain an email across verified account changes. */
export function AccountEmail() {
  const scope = useSyncExternalStore(subscribeVerifiedMembership, getVerifiedMembership, () => null);
  const [account, setAccount] = useState<{ userId: string; email: string } | null>(null);
  useEffect(() => {
    let active = true;
    const update = (user: { id: string; email?: string } | null | undefined) => {
      if (active) setAccount(user?.email ? { userId: user.id, email: user.email } : null);
    };
    void supabase.auth.getSession().then(({ data }) => update(data.session?.user));
    const { data } = supabase.auth.onAuthStateChange((_event, session) => update(session?.user));
    return () => { active = false; data.subscription.unsubscribe(); };
  }, [scope?.userId]);
  return <p className="min-h-5 break-all text-sm font-semibold" aria-label="Signed-in email">
    {scope && account?.userId === scope.userId ? account.email : ""}
  </p>;
}