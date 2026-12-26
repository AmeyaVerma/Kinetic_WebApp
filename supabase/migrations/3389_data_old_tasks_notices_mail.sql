-- 3389 DATA (RKS audit F77, F167, F74). Run after 3380 to 3385. Nothing is deleted. Old values are kept in _kept_3389, so the undo puts them back.
-- 1) The 26 automatic tasks still open (all made by 'Lifecycle', all for one person) go from Open to Cancelled. Listed below with booking and step.
--    A task that was finished in the meantime is left alone.
-- 2) Bell notices of RKS from before 22 Dec 2026 that were never read are marked read once: BL checks, old approvals, decided requests, deleted records,
--    Zoho differences and page errors (140 on 25 Dec). Members joined or suspended, password resets, invoice approvals and mentions stay unread.
-- 3) RKS mail that is Queued (126 BL check mails of 12 to 23 Dec, none ever sent) goes to Expired, so a mailbox connected later does not send it.
-- 4) profiles.known_as (new, empty) for the three staff, as the office calls them: "Chitra ma'am", "Sudarshan sir", "Dhananjay sir".
create table if not exists public._kept_3389 (tbl text not null, id uuid not null, was text, primary key (tbl, id));
alter table public._kept_3389 enable row level security;
revoke all on public._kept_3389 from public, anon, authenticated;
with t(id) as (values
  ('8dee4739-e744-4a58-8dfb-c4339571d493'::uuid) /* RKSF2627000001: MBL and HBL checked */,
  ('11afc152-e070-44fc-b9cf-37e24a411561'::uuid) /* RKSF2627000001: MBL and HBL finalisation */,
  ('af0b60ff-2c38-4293-9d51-60aeb023d561'::uuid) /* RKSF2627000009: Shipment on hold by agent (optional) */,
  ('eb0909c9-8880-4cff-ba29-fd105cae7f8c'::uuid) /* RKSF2627000010: MBL and HBL finalisation */,
  ('af67e824-c0a7-41dd-b06c-e7689ba08a7a'::uuid) /* RKSF2627000010: DO order raised on the line's portal */,
  ('cae9f854-948a-4280-9591-e3d071153844'::uuid) /* RKSF2627000011: DO order raised on the line's portal */,
  ('4624c49a-7b8c-41a9-ac4c-f6740e1c5698'::uuid) /* RKSF2627000011: Release BL received (optional) */,
  ('9aac2d95-10c9-433d-9a1b-0afc817694fe'::uuid) /* RKSF2627000012: DO order raised on the line's portal */,
  ('36cf059e-dbbf-414d-96e5-ac44f6655a89'::uuid) /* RKSF2627000012: Shipment on hold by agent (optional) */,
  ('84dd8b8d-4419-45ab-8d8e-5139f1a345c1'::uuid) /* RKSF2627000013: OBL received or MBL released (optional) */,
  ('09108d41-7e66-4ce8-bf71-4aa6b23e8fbe'::uuid) /* RKSF2627000013: Shipment on hold by agent (optional) */,
  ('6833f3b1-b9ad-461c-bf37-f40c178b4e20'::uuid) /* RKSF2627000014: Release BL received (optional) */,
  ('512d04ec-cb01-48be-b89d-c2163168b9e1'::uuid) /* RKSF2627000015: DO order raised on the line's portal */,
  ('0c24454b-9bcd-4da4-a149-fbc1b039c880'::uuid) /* RKSF2627000015: Release BL received (optional) */,
  ('18600a84-3b17-485a-8b22-626a59a323d8'::uuid) /* RKSF2627000016: Release BL received (optional) */,
  ('e279695f-d5a1-4e0a-90c6-01323b32fc8b'::uuid) /* RKSF2627000016: DO request raised */,
  ('2db7a172-13dc-4252-a377-dd5a8473dbc3'::uuid) /* RKSF2627000017: DO order raised on the line's portal */,
  ('0c2291f4-cb77-4dc8-98e2-e506fbe21cb8'::uuid) /* RKSF2627000017: Release BL received (optional) */,
  ('aab4a1ca-2845-426f-b94f-bf297066f060'::uuid) /* RKSF2627000020: DO order raised on the line's portal */,
  ('2c46f892-a3e3-4995-a005-ba40143f905b'::uuid) /* RKSF2627000021: Freight certificate sent */,
  ('9a1f3752-a819-4b1c-a2cf-14a6b037f46d'::uuid) /* RKSF2627000022: DO order raised on the line's portal */,
  ('1eb198a5-d41a-463f-aea9-3913cec9a205'::uuid) /* RKSF2627000024: DO order raised on the line's portal */,
  ('80050dc1-b4d7-44d4-9998-6b2e4e8d6645'::uuid) /* RKSF2627000025: DO order raised on the line's portal */,
  ('a4a9812d-f80d-45b9-933a-9dabb6b72c11'::uuid) /* RKSF2627000028: Freight certificate sent */,
  ('f9f44234-2796-4ea6-8f85-dc3ed8530028'::uuid) /* RKSF2627000029: Freight certificate sent */,
  ('600eb8c7-4903-497b-89a6-b95b53d72886'::uuid) /* RKSF2627000030: MBL and HBL finalisation */),
k as (insert into public._kept_3389 (tbl, id, was) select 'work_items', w.id, w.status from public.work_items w join t using (id) where w.status = 'Open' and w.created_by_name = 'Lifecycle' on conflict do nothing returning id)
update public.work_items w set status = 'Cancelled' from k where w.id = k.id;
with k as (insert into public._kept_3389 (tbl, id) select 'notifications', n.id from public.notifications n
  where n.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and n.read_at is null and n.created_at < '2026-12-22 00:00+05:30'
    and n.type in ('bl_check', 'approval_waiting', 'request_decided', 'record_deleted', 'zoho_mismatch', 'page_error') on conflict do nothing returning id)
update public.notifications n set read_at = now() from k where n.id = k.id;
with k as (insert into public._kept_3389 (tbl, id, was) select 'notification_outbox', o.id, o.last_error from public.notification_outbox o
  where o.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and o.channel = 'email' and o.status = 'Queued' and o.event_type <> 'otp' on conflict do nothing returning id)
update public.notification_outbox o set status = 'Expired', last_error = 'No email sender was connected (3389)' from k where o.id = k.id;
update public.profiles p set known_as = v.k from (values ('0137b53c-1264-43df-82ca-938a564fc977'::uuid, 'Chitra ma''am'), ('be7d3715-3883-4584-82d2-323e96d64cc8'::uuid, 'Sudarshan sir'), ('8b16fab2-7df4-442e-adf7-4275c75bc2cd'::uuid, 'Dhananjay sir')) v(id, k)
 where p.id = v.id and p.known_as is null;
