-- Undo 3622: the two functions as they were, the boxes offered again, the sets gone
set local lock_timeout = '5s'; -- a busy table is waited for 5 seconds at most; then this file stops, nothing is changed, and it is run again
do $u$ declare r record; begin
  for r in select body from public._functions_before where migration = 3622 and signature <> '(done)' loop execute r.body; end loop;
end $u$;
delete from public._functions_before where migration = 3622;
update public.access_catalogue set retired = false where key in (
  'kb.customer_uploads.use', 'kb.documents.bl_amend.use', 'kb.documents.bl_issue.use', 'kb.documents.letters.use', 'kb.documents.manifest.use',
  'kb.documents.pdf.use', 'kb.documents.signing.use', 'kb.documents.vgm.use', 'kb.hold.use', 'kb.parties.use', 'kb.parties.view', 'kb.product.use',
  'kb.product.view', 'kb.roll_cargo.use', 'kb.yard.use', 'kb.yard.view', 'kbookings.quotations.use', 'kbookings.rate_cards.use', 'kf.activities.use',
  'kf.activities.view', 'kf.agents.use', 'kf.agents.view', 'kf.overview.use', 'kf.overview.view', 'kf.product.use', 'kf.product.view', 'kf.rates.use',
  'kf.rates.view', 'kf.yard.use', 'kf.yard.view', 'mnr.alerts.use', 'mnr.cost.view', 'mnr.export.use', 'mnr.jobs.estimate.use', 'mnr.jobs.photos.use',
  'mnr.position.view');
drop table if exists public.access_sets;
notify pgrst, 'reload schema';
