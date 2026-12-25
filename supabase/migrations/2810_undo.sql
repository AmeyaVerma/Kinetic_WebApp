-- Undo 2810. WARNING: this re-opens audit findings H1 and H2 (anyone can move voyage dates; any login can write charge lines). Emergency only.
grant execute on function public.kl_voyage_from_leg(uuid, jsonb, text[], boolean) to public, anon, authenticated;
grant insert, update, delete, truncate on public.booking_charge_lines to authenticated, anon;
