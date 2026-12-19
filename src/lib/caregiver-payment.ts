export type CaregiverPaymentType = "paid" | "unpaid";

/** Only deliberately changed leave switches are saved; an unloaded setting is never overwritten. */
export function caregiverLeavePatch(input: {
  sick_time_enabled: boolean;
  pto_enabled: boolean;
  sickTimeChanged: boolean;
  ptoChanged: boolean;
}, settingsLoaded: boolean): { sick_time_enabled?: boolean; pto_enabled?: boolean } {
  if (!settingsLoaded && (input.sickTimeChanged || input.ptoChanged)) {
    throw new Error("Leave settings are still loading. Wait for them to finish before saving.");
  }
  const patch: { sick_time_enabled?: boolean; pto_enabled?: boolean } = {};
  if (input.sickTimeChanged) patch.sick_time_enabled = input.sick_time_enabled;
  if (input.ptoChanged) patch.pto_enabled = input.pto_enabled;
  return patch;
}

/** Classification is descriptive; only new records receive a Timesheets default. */
export function caregiverPaymentPatch(input: {
  id?: string | null;
  caregiver_payment_type?: CaregiverPaymentType | null;
  timesheets_enabled?: boolean;
  sick_time_enabled?: boolean;
  pto_enabled?: boolean;
}): { caregiver_payment_type?: CaregiverPaymentType | null; timesheets_enabled?: boolean; sick_time_enabled?: boolean; pto_enabled?: boolean } {
  const patch: { caregiver_payment_type?: CaregiverPaymentType | null; timesheets_enabled?: boolean; sick_time_enabled?: boolean; pto_enabled?: boolean } = {};
  // Leave types are per-caregiver switches; recorded hours are never changed by turning one off.
  for (const key of ["sick_time_enabled", "pto_enabled"] as const) {
    const value = input[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") throw new Error("Invalid leave setting");
    patch[key] = value;
  }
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