import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { listMyFamilies, setActiveHousehold } from "@/lib/my-families.functions";
import { createCaregiverWorkspace } from "@/lib/independent-caregiver.functions";

/**
 * Shared "My Families" list for every caregiver: connected households (read-only
 * access decided by each household) plus privately managed family contacts.
 */
export function MyFamiliesSection({ context }: { context: "household" | "private" }) {
  const load = useServerFn(listMyFamilies);
  const activate = useServerFn(setActiveHousehold);
  const createWorkspace = useServerFn(createCaregiverWorkspace);
  const [busy, setBusy] = useState(false);
  const families = useQuery({ queryKey: ["my-families"], queryFn: () => load(), staleTime: 30_000 });

  const open = async (familyId: string) => {
    setBusy(true);
    try {
      await activate({ data: { family_id: familyId } });
      // Full reload so every household-scoped view refreshes to the chosen family.
      window.location.assign("/today");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not switch households");
      setBusy(false);
    }
  };
  const startWorkspace = async () => {
    setBusy(true);
    try {
      await createWorkspace({ data: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC" } });
      window.location.assign("/caregiver/onboarding");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not set up your private workspace");
      setBusy(false);
    }
  };

  const data = families.data;
  const contacts = data?.contacts.filter((c) => !c.archived) ?? [];
  return (
    <section className="space-y-2" aria-labelledby="my-families-heading">
      <h2 id="my-families-heading" className="text-sm font-bold tracking-wide text-muted-foreground uppercase">My Families</h2>
      <div className="divide-y divide-border-soft overflow-hidden rounded-2xl border border-border-soft bg-card">
        {families.isError ? (
          <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm">
            <span className="text-destructive">Could not load your families.</span>
            <Button size="sm" variant="outline" onClick={() => void families.refetch()}>Try again</Button>
          </div>
        ) : !data ? (
          <p role="status" className="px-4 py-3 text-sm text-muted-foreground">Loading…</p>
        ) : (
          <>
            {data.households.map((h) => (
              <div key={h.family_id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{h.name}</p>
                  <p className="text-xs text-muted-foreground">Connected household · {h.caregiver ? "Caregiver" : h.role === "viewer" ? "View only" : h.role === "owner" ? "Owner" : "Editor"}</p>
                </div>
                {h.active && context === "household" ? (
                  <span className="shrink-0 text-xs font-semibold text-muted-foreground">Current</span>
                ) : context === "private" ? null : (
                  <Button size="sm" variant="outline" className="shrink-0" disabled={busy} onClick={() => void open(h.family_id)}>Open</Button>
                )}
              </div>
            ))}
            {contacts.map((c) => (
              <div key={c.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{c.name}</p>
                  <p className="text-xs text-muted-foreground">Family contact · managed by you</p>
                </div>
              </div>
            ))}
            {data.households.length === 0 && contacts.length === 0 ? (
              <p className="px-4 py-3 text-sm text-muted-foreground">No families yet.</p>
            ) : null}
            {data.workspace && context === "household" ? (
              <div className="px-4 py-3">
                <Button asChild size="sm" variant="outline"><Link to="/caregiver/settings">Manage my family contacts</Link></Button>
              </div>
            ) : null}
            {data.can_create_workspace ? (
              <div className="space-y-2 px-4 py-3">
                <p className="text-xs text-muted-foreground">Track work for families who don't use the app in your own private calendar. Your household access stays the same.</p>
                <Button size="sm" disabled={busy} onClick={() => void startWorkspace()}>Add my own family contacts</Button>
              </div>
            ) : null}
          </>
        )}
      </div>
    </section>
  );
}
