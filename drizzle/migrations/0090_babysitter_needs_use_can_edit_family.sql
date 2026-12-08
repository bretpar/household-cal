DROP POLICY "Household managers read babysitter needs" ON public.event_babysitter_needs;
DROP POLICY "Household managers clear babysitter needs" ON public.event_babysitter_needs;
DROP POLICY "Household managers add babysitter needs" ON public.event_babysitter_needs;
CREATE POLICY "Household managers read babysitter needs" ON public.event_babysitter_needs FOR SELECT TO authenticated USING (public.can_edit_family(family_id));
CREATE POLICY "Household managers clear babysitter needs" ON public.event_babysitter_needs FOR DELETE TO authenticated USING (public.can_edit_family(family_id));
CREATE POLICY "Household managers add babysitter needs" ON public.event_babysitter_needs FOR INSERT TO authenticated WITH CHECK (public.can_edit_family(family_id) AND EXISTS (SELECT 1 FROM public.events e WHERE e.id = event_babysitter_needs.event_id AND e.family_id = event_babysitter_needs.family_id));