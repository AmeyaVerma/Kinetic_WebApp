-- 1284: Kinetic access for Chitra Lad (doc@), Sudarshan (accounts@) and Dhananjay (mnr@), 18 Dec 2026.
-- Before this, Chitra had no Kinetic ticks at all, and Sudarshan and Dhananjay had only the shared ("both") ticks,
-- so none of the three could open NVOCC bookings, Kinetic freight bookings, Fleet or M&R on Kinetic.
-- Rule (Siddharth): Kinetic matches RKS. So each person gets on Kinetic:
--   1. every tick they hold on RKS (Kinetic freight uses the same rb.* screens), minus money and profit ticks
--      (kl_money_key / profit_key; my_access() drops those for Kinetic staff anyway),
--   2. the NVOCC twin of each RKS booking tick (rb.* -> kb.* / kf.*, bookings.* -> kbookings.*),
--   3. their team's Kinetic ticks: Docs (Chitra), Accounts (Sudarshan), MNR (Dhananjay), as in KL_PRESETS.
-- Adds rows only (on conflict do nothing). Undo: 1284_undo.sql removes exactly the rows recorded in _fix_1284. (Written as 1276; renumbered, live table renamed to _fix_1284.)
begin;
create table if not exists public._fix_1284 (tenant_id uuid, user_id uuid, key text, primary key (tenant_id, user_id, key));
alter table public._fix_1284 enable row level security;

with kl as (select '346b813c-572d-487a-ba55-e800f04753fd'::uuid id),
     rks as (select '1aca8f16-a17c-4a99-96a9-a67302d0a430'::uuid id),
     ppl as (select p.id uid, p.email from public.profiles p where p.email in ('doc@kintlog.com','accounts@kintlog.com','mnr@kintlog.com')
              and exists (select 1 from public.memberships m where m.user_id = p.id and m.tenant_id = (select id from kl) and m.role = 'staff')),
     rks_keys as (select g.user_id uid, g.key from public.access_grants g where g.tenant_id = (select id from rks) and g.user_id in (select uid from ppl)),
     twin(src, dst) as (values
       ('bookings.list.view','kbookings.nvocc_list.view'), ('bookings.list.view','kbookings.ff_list.view'),
       ('bookings.export.use','kbookings.nvocc_export.use'), ('bookings.export.use','kbookings.ff_export.use'),
       ('bookings.new.use','kbookings.nvocc_new.use'), ('bookings.new.use','kbookings.ff_new.use'),
       ('rb.overview.view','kb.overview.view'), ('rb.overview.view','kf.overview.view'),
       ('rb.shipment.view','kb.shipment.view'), ('rb.shipment.view','kb.parties.view'), ('rb.shipment.view','kb.product.view'),
       ('rb.shipment.view','kf.shipment.view'), ('rb.shipment.view','kf.product.view'), ('rb.shipment.view','kf.agents.view'),
       ('rb.shipment.use','kb.overview.use'), ('rb.shipment.use','kb.shipment.use'), ('rb.shipment.use','kb.parties.use'), ('rb.shipment.use','kb.product.use'),
       ('rb.shipment.use','kf.overview.use'), ('rb.shipment.use','kf.shipment.use'), ('rb.shipment.use','kf.product.use'), ('rb.shipment.use','kf.agents.use'),
       ('rb.container.view','kb.container.view'), ('rb.container.view','kb.yard.view'), ('rb.container.view','kf.container.view'),
       ('rb.container.view','kf.yard.view'), ('rb.container.view','kf.activities.view'), ('rb.container.view','kl.fleet.view'),
       ('rb.lifecycle.container_dates.use','kb.container.use'), ('rb.lifecycle.container_dates.use','kb.yard.use'),
       ('rb.lifecycle.container_dates.use','kf.container.use'), ('rb.lifecycle.container_dates.use','kf.yard.use'), ('rb.lifecycle.container_dates.use','kf.activities.use'),
       ('rb.documents.view','kb.documents.view'), ('rb.documents.view','kf.documents.view'), ('rb.documents.view','kl.bl_manifest.view'),
       ('rb.documents.use','kb.documents.use'), ('rb.documents.use','kb.documents.vgm.use'), ('rb.documents.use','kb.documents.manifest.use'),
       ('rb.documents.use','kb.documents.letters.use'), ('rb.documents.use','kf.documents.use'),
       ('rb.documents.generate_pdf.use','kb.documents.pdf.use'), ('rb.documents.download.use','kb.documents.pdf.use'),
       ('rb.documents.issue.use','kb.documents.bl_issue.use'), ('rb.documents.issue.use','kb.documents.bl_amend.use'),
       ('rb.invoicing.view','kb.invoicing.view'), ('rb.invoicing.view','kf.invoicing.view'),
       ('rb.history.view','kb.audit.view'),
       ('rep.shipments.view','rep.freedays_k.view'),
       ('detention.page.view','kl.dnd.view')),
     team(email, key) as (values
       ('doc@kintlog.com','kl.fleet.view'), ('doc@kintlog.com','kl.equipment.use'), ('doc@kintlog.com','kl.bl_manifest.view'),
       ('doc@kintlog.com','kl.do_desk.use'), ('doc@kintlog.com','kl.portal_requests.use'), ('doc@kintlog.com','kb.documents.pdf.use'),
       ('accounts@kintlog.com','kb.invoicing.use'), ('accounts@kintlog.com','kf.invoicing.use'), ('accounts@kintlog.com','kl.amounts.view'),
       ('mnr@kintlog.com','mnr.fleet.view'), ('mnr@kintlog.com','mnr.fleet.use'), ('mnr@kintlog.com','mnr.jobs.view'), ('mnr@kintlog.com','mnr.jobs.use'),
       ('mnr@kintlog.com','mnr.jobs.photos.use'), ('mnr@kintlog.com','mnr.jobs.estimate.use'), ('mnr@kintlog.com','mnr.alerts.view'),
       ('mnr@kintlog.com','mnr.alerts.use'), ('mnr@kintlog.com','mnr.position.view'), ('mnr@kintlog.com','mnr.export.use'),
       ('mnr@kintlog.com','kl.fleet.view'), ('mnr@kintlog.com','kl.equipment.use'), ('mnr@kintlog.com','kl.dnd.view')),
     wanted as (
       select uid, key from rks_keys
       union select r.uid, t.dst from rks_keys r join twin t on t.src = r.key
       union select p.uid, t.key from ppl p join team t on t.email = p.email),
     ok as (select w.uid, w.key from wanted w join public.access_catalogue c on c.key = w.key
             where not public.kl_money_key(w.key) and not public.profit_key(w.key)),
     ins as (insert into public.access_grants (tenant_id, user_id, key, granted_by)
             select (select id from kl), uid, key, 'SQL 1284 (Kinetic = RKS)' from ok
             on conflict do nothing
             returning tenant_id, user_id, key)
insert into public._fix_1284 select tenant_id, user_id, key from ins on conflict do nothing;
commit;
