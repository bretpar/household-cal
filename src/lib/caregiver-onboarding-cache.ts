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

/**
 * Only an enabled workspace query whose server read succeeded during this mount may send a
 * caregiver back to setup. Disabled, cached, placeholder, in-flight or failed reads never do,
 * whatever their staleness says.
 */
export function shouldRedirectToCaregiverOnboarding(query: {
  enabled: boolean;
  data: CaregiverSetupCache | undefined;
  isSuccess: boolean;
  isPlaceholderData: boolean;
  isFetchedAfterMount: boolean;
  isFetching: boolean;
}) {
  return query.enabled && query.isSuccess && !query.isPlaceholderData && query.isFetchedAfterMount && !query.isFetching
    && query.data?.workspace.onboarding_finished_at === null && !query.data.invited;
}
