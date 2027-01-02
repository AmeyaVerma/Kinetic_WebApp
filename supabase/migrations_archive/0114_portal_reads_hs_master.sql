-- Customers and agents search the HS master (spec v2). It is public reference
-- data, so portal accounts get read access; writing stays with master editors.
-- Found by testing the "request a missing HS code" form as a real customer: the
-- master was readable only by company members, so a customer's search found
-- nothing and the "already in the master" check could never fire.
drop policy if exists "portal reads hs_codes" on public.hs_codes;
create policy "portal reads hs_codes" on public.hs_codes for select to authenticated
  using (public.portal_kind() is not null);
drop policy if exists "portal reads hs_headings" on public.hs_headings;
create policy "portal reads hs_headings" on public.hs_headings for select to authenticated
  using (public.portal_kind() is not null);
drop policy if exists "portal reads hs_chapters" on public.hs_chapters;
create policy "portal reads hs_chapters" on public.hs_chapters for select to authenticated
  using (public.portal_kind() is not null);
