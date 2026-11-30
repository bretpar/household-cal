import { ChevronDown } from "lucide-react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";

/** Explanation only; describes existing caregiver Google behaviour without changing it. */
export function CaregiverGoogleHelp() {
  return <Collapsible className="rounded-2xl border border-border-soft bg-card">
    <CollapsibleTrigger className="group flex min-h-11 w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm font-semibold">
      How Google Calendar works here
      <ChevronDown className="size-4 shrink-0 transition-transform group-data-[state=open]:rotate-180" aria-hidden />
    </CollapsibleTrigger>
    <CollapsibleContent>
      <ul className="list-disc space-y-1.5 px-4 pb-4 pl-8 text-sm text-muted-foreground">
        <li>Connect a personal or work Google account to send your private babysitting shifts to one Google calendar you choose and can edit.</li>
        <li>The app creates, updates and removes its own copies of those shifts in Google.</li>
        <li>Changes you make directly in Google don't come back into your private schedule here.</li>
        <li>Events from connected families aren't copied to your Google Calendar through this connection.</li>
        <li>With Read Only family access you can view the family events shared with you, but not change them.</li>
        <li>With Editable access you can change shared family events the family allows. Those changes can reach Google through the family's own Google connection, when they have one.</li>
        <li>Connecting Google doesn't share your private calendar with any family.</li>
      </ul>
    </CollapsibleContent>
  </Collapsible>;
}
