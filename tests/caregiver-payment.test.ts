import { describe, expect, it } from "vitest";
import { caregiverPaymentPatch } from "../src/lib/caregiver-payment";

describe("caregiver payment defaults", () => {
  it("enables Timesheets for a new paid caregiver", () => {
    expect(caregiverPaymentPatch({ caregiver_payment_type: "paid" }).timesheets_enabled).toBe(true);
  });
  it("disables Timesheets for a new unpaid caregiver", () => {
    expect(caregiverPaymentPatch({ caregiver_payment_type: "unpaid" }).timesheets_enabled).toBe(false);
  });
  it("honors owner overrides for both classifications", () => {
    expect(caregiverPaymentPatch({ caregiver_payment_type: "paid", timesheets_enabled: false }).timesheets_enabled).toBe(false);
    expect(caregiverPaymentPatch({ caregiver_payment_type: "unpaid", timesheets_enabled: true }).timesheets_enabled).toBe(true);
  });
  it("does not reset an existing caregiver's Timesheets when classifying them", () => {
    expect(caregiverPaymentPatch({ id: "existing", caregiver_payment_type: "unpaid" })).toEqual({ caregiver_payment_type: "unpaid" });
  });
  it("leaves legacy saves and login permissions untouched", () => {
    expect(caregiverPaymentPatch({ id: "existing" })).toEqual({});
    expect(Object.keys(caregiverPaymentPatch({ caregiver_payment_type: "paid" }))).toEqual(["caregiver_payment_type", "timesheets_enabled"]);
  });
});