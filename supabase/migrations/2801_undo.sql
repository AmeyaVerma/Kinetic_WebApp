-- Undo 2801: give Seema back her Fedrex membership.
insert into public.memberships select * from public._membership_2801_before on conflict do nothing;
