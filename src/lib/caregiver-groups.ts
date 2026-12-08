export type CaregiverPaymentGroup = "paid" | "unpaid" | "unclassified";

export const CAREGIVER_GROUP_LABELS: Record<CaregiverPaymentGroup, string> = {
  paid: "Paid",
  unpaid: "Unpaid",
  unclassified: "Unclassified",
};

/** Groups caregivers under Paid, Unpaid, Unclassified (empty groups omitted), keeping input order. */
export function groupCaregivers<T>(
  items: T[],
  paymentType: (item: T) => string | null | undefined,
): { key: CaregiverPaymentGroup; label: string; items: T[] }[] {
  const order: CaregiverPaymentGroup[] = ["paid", "unpaid", "unclassified"];
  return order
    .map((key) => ({
      key,
      label: CAREGIVER_GROUP_LABELS[key],
      items: items.filter((item) => {
        const t = paymentType(item);
        return key === "unclassified" ? t !== "paid" && t !== "unpaid" : t === key;
      }),
    }))
    .filter((g) => g.items.length > 0);
}
