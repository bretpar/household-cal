export type CaregiverPaymentType = "paid" | "unpaid";

/** Classification is descriptive; only new records receive a Timesheets default. */
export function caregiverPaymentPatch(input: {
  id?: string | null;
  caregiver_payment_type?: CaregiverPaymentType | null;
  timesheets_enabled?: boolean;
}): { caregiver_payment_type?: CaregiverPaymentType | null; timesheets_enabled?: boolean } {
  const patch: { caregiver_payment_type?: CaregiverPaymentType | null; timesheets_enabled?: boolean } = {};
  if (input.caregiver_payment_type !== undefined) {
    if (input.caregiver_payment_type !== null && input.caregiver_payment_type !== "paid" && input.caregiver_payment_type !== "unpaid") {
      throw new Error("Choose Paid Caregiver or Unpaid Caregiver");
    }
    patch.caregiver_payment_type = input.caregiver_payment_type;
  }
  if (input.timesheets_enabled !== undefined) {
    if (typeof input.timesheets_enabled !== "boolean") throw new Error("Invalid Timesheets setting");
    patch.timesheets_enabled = input.timesheets_enabled;
  } else if (!input.id && input.caregiver_payment_type) {
    patch.timesheets_enabled = input.caregiver_payment_type === "paid";
  }
  return patch;
}