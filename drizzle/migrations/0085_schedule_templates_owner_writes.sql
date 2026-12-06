DROP POLICY IF EXISTS "Editors create schedule templates" ON public.babysitter_schedule_templates;
DROP POLICY IF EXISTS "Editors edit schedule templates" ON public.babysitter_schedule_templates;
DROP POLICY IF EXISTS "Editors delete schedule templates" ON public.babysitter_schedule_templates;
CREATE POLICY "Owners create schedule templates" ON public.babysitter_schedule_templates FOR INSERT TO authenticated WITH CHECK (public.is_family_owner(family_id));
CREATE POLICY "Owners edit schedule templates" ON public.babysitter_schedule_templates FOR UPDATE TO authenticated USING (public.is_family_owner(family_id)) WITH CHECK (public.is_family_owner(family_id));
CREATE POLICY "Owners delete schedule templates" ON public.babysitter_schedule_templates FOR DELETE TO authenticated USING (public.is_family_owner(family_id));