-- Undo 2451: the placement Kinetic had on 21 Dec before the new BL form.
update public.company_settings s
   set asset_placement = '{"stamp":{"x":452,"y":44,"width":78,"height":101},"signature":{"x":452,"y":44,"width":78,"height":101},"surrender":{"x":424,"y":188,"width":145,"height":35}}'::jsonb
 where public.kl_tenant(s.tenant_id);
