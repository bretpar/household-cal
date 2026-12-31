import { useSyncExternalStore } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { getVerifiedMembership, subscribeVerifiedMembership } from "@/lib/auth-guard";
import { scheduleAgreementsEnabled } from "@/lib/schedule-agreement-gate";
import { getReviewHouseholds } from "@/lib/schedule-agreement.functions";

export function useReviewAccount() {
  return useSyncExternalStore(subscribeVerifiedMembership, getVerifiedMembership, () => null)
    ?.userId;
}
const noHouseholds: readonly string[] = [];

export function useReviewHouseholds(): readonly string[] {
  return useReviewAccess().households;
}

export function useReviewAccess() {
  const user = useReviewAccount();
  const fetch = useServerFn(getReviewHouseholds);
  const enabled = !!user && scheduleAgreementsEnabled;
  const query = useQuery({
    queryKey: ["schedule-households", user],
    enabled,
    gcTime: 0,
    retry: false,
    staleTime: 15000,
    refetchInterval: 30000,
    refetchOnWindowFocus: "always",
    queryFn: ({ signal }) => fetch({ signal }),
  });
  return {
    households: enabled && query.isSuccess ? query.data : noHouseholds,
    pending: enabled && query.isPending,
    failed: enabled && query.isError,
    retry: query.refetch,
  };
}
