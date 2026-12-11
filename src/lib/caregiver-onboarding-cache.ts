import type { QueryClient } from "@tanstack/react-query";
import { invalidateFencedRanges, rangeFenceFor } from "@/lib/caregiver-range-fence";

type CaregiverSetupCache = {
  invited: boolean;
  workspace: { onboarding_finished_at: string | null };
};

/** Keep cached calendar rows, but replace their now-committed setup state before navigating. */
export async function completeCaregiverOnboardingCache(queryClient: QueryClient, userId: string, finishedAt: string) {
  queryClient.setQueriesData<CaregiverSetupCache>({ queryKey: ["caregiver-work", userId] }, current => current
    ? { ...current, workspace: { ...current.workspace, onboarding_finished_at: finishedAt } }
    : current);
  await invalidateFencedRanges(queryClient, rangeFenceFor(queryClient), ["caregiver-work", userId]);
}

/** Cached or placeholder setup state must verify again before it can send a caregiver back to setup. */
export function shouldRedirectToCaregiverOnboarding(query: {
  data: CaregiverSetupCache | undefined;
  isSuccess: boolean;
  isPlaceholderData: boolean;
  isStale: boolean;
}) {
  return query.isSuccess && !query.isPlaceholderData && !query.isStale
    && query.data?.workspace.onboarding_finished_at === null && !query.data.invited;
}
