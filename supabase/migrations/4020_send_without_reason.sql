-- 4020 (Siddharth, 28 Dec 2026): "no need for this pop up, remove asap": an invoice goes for approval at RKS and Kinetic without a written reason when something differs from the booking (3314).
-- The approvers still see what differs, on the approval. One thing stays: a local charge under the agreed rate needs its own reason (3602), written in the Local charges box.
-- Fedrex: never had this. Undo: 4020_undo.sql
set local lock_timeout = '5s';
do $g$ begin if exists (select 1 from public._functions_before where migration = 4020) then raise exception '4020 has already been run. Nothing was changed.'; end if; end $g$;
do $x$ declare r text[]; d text; s text := 'public.rks_invoice_approval_send(uuid,text,text)'; o text; begin
  d := pg_get_functiondef(s::regprocedure); o := d;
  foreach r slice 1 in array array[
    ['-- 3314: sent although something does not match: say why, so the approvers read it', '-- 3314, 4020: only a local charge under the agreed rate still needs a reason; anything else that differs is shown to the approvers'],
    ['where z ->> ''topic'' <> ''Zoho'' and (z ->> ''topic'' <> ''Local charges'' or z ->> ''text'' ~ ''No reason is written\.$'')) then', 'where z ->> ''topic'' = ''Local charges'' and z ->> ''text'' ~ ''No reason is written\.$'') then'],
    ['Something does not match the booking. Write why it is right (10 letters or more), or correct it first.', 'A local charge is under the agreed rate. Write why in the Local charges box (10 letters or more), or use the agreed rate.']] loop
    if (length(d) - length(replace(d, r[1], ''))) / length(r[1]) <> 1 then raise exception '4020: % has changed near: %', s, left(r[1], 50); end if;
    d := replace(d, r[1], r[2]);
  end loop;
  insert into public._functions_before (migration, signature, body) values (4020, s, o);
  execute d;
end $x$;
insert into public._functions_before (migration, signature, body) values (4020, '(done)', 'select 1');
notify pgrst, 'reload schema';
