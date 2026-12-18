-- 1284 proof (read only). Kinetic ticks per person, and what my_access-style filtering leaves them.
select p.email, count(*) ticks,
       count(*) filter (where g.key like 'kb.%' or g.key like 'kbookings.%') nvocc_ticks,
       count(*) filter (where g.key like 'mnr.%' or g.key like 'kl.%') equip_ticks,
       count(*) filter (where public.kl_money_key(g.key) or public.profit_key(g.key)) money_ticks_should_be_0
  from public.access_grants g join public.profiles p on p.id = g.user_id
 where g.tenant_id = '346b813c-572d-487a-ba55-e800f04753fd' and p.email in ('doc@kintlog.com','accounts@kintlog.com','mnr@kintlog.com')
 group by 1 order by 1;
-- RKS ticks unchanged (18 Dec before: doc 115, accounts 124, mnr 98)
select p.email, count(*) from public.access_grants g join public.profiles p on p.id = g.user_id
 where g.tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and p.email in ('doc@kintlog.com','accounts@kintlog.com','mnr@kintlog.com') group by 1 order by 1;
