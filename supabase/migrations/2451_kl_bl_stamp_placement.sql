-- 2451 (Siddharth, 21 Dec): where the signature and surrender stamp land on Kinetic's BL form (the new BL maker).
-- His words: "Make sure to use the signature on all bls except Draft bl and the surrender stamp on surrender bls", with a
-- screenshot of a surrendered BL: surrender stamp at the top right of the cargo area, signature stamp in the As Agent box,
-- left of "Authorised Signatory". Points from the bottom-left of the page, as sign-document draws them.
-- The rule itself is unchanged and already in sign-document: Draft gets nothing, Surrender gets signature + surrender stamp,
-- every other type the signature. Kinetic only. Undo: 2451_undo.sql (puts back the 21 Dec values).
update public.company_settings s
   set asset_placement = jsonb_build_object(
         'signature', jsonb_build_object('x', 416, 'y', 71, 'width', 60, 'height', 78),
         'stamp',     jsonb_build_object('x', 416, 'y', 71, 'width', 60, 'height', 78),
         'surrender', jsonb_build_object('x', 428, 'y', 329, 'width', 138, 'height', 32))
 where public.kl_tenant(s.tenant_id);
