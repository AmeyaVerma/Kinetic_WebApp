-- 2806 (Siddharth, 22 Dec, access plan): Capt. Khurana gets the simple view at Kinetic too (lib/simpleView.ts). Undo: 2806_undo.sql.
update public.memberships set simple_view = true where user_id = '2aee237f-6dc4-4a4a-8fc6-4d77839cd579' and tenant_id = '346b813c-572d-487a-ba55-e800f04753fd';
