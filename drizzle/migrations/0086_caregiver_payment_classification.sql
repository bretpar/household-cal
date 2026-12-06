ALTER TABLE public.family_members
  ADD COLUMN caregiver_payment_type text NULL
  CONSTRAINT family_members_caregiver_payment_type_check
  CHECK (caregiver_payment_type IN ('paid', 'unpaid'));
COMMENT ON COLUMN public.family_members.caregiver_payment_type IS 'Optional caregiver payment classification; does not grant access or determine Timesheet eligibility for existing caregivers.';