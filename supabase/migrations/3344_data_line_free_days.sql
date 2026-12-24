-- 3344 (F121), DATA: the usual free days of two lines, so a new booking on that line starts with them. Only lines whose live DOs prove the number.
--   MSC: blank -> 14. DO end day = arrival day + 14, the arrival day counted: RKSF2627000007 (3 to 16 Dec), 014 and 016 (16 to 29 Dec), 013 (at ICD Tumb 21 Dec to 3 Jan).
--   TNS: blank -> 14. RKSF2627000009 (12 to 25 Dec), one DO only.
-- The other 21 lines stay blank: no DO of theirs shows it. Bookings that exist are not touched (RKSF2627000010, 022, 024 and 058 have 21 agreed with MSC).
update public.lines set free_days = 14 where tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430' and free_days is null
   and id in ('8d1186af-63c5-4831-b14f-3f8997b4ed22', 'd85c6258-ad78-4a79-b0ee-e1bc1d92b664');
