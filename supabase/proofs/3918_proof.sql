-- Read only. Every row must say true.
select 'every charge carries 5 or 18' what, not exists (select 1 from public.cfs_charges where gst_rate is null or gst_rate not in (5, 18))
union all select 'the charge master refuses another rate', count(*) = 1 and bool_and(tgenabled = 'O') from pg_trigger where tgname = 'cfs_charge_gst' and tgrelid = 'public.cfs_charges'::regclass
union all select 'a credit note needs an Admin', position('A credit note is approved or rejected by an Admin.' in prosrc) > 0 and position('not public.is_admin() then raise exception ''You cannot approve' in prosrc) > 0 from pg_proc where oid = 'public.cfs_note_before()'::regprocedure
union all select 'a purchase bill takes 18 at most', position('GST cannot be more than 18%%.' in prosrc) > 0 and position('between 0 and 40' in prosrc) = 0 from pg_proc where oid = 'public.cfs_save_bill(jsonb,jsonb)'::regprocedure
union all select 'nobody calls the check from outside', not has_function_privilege('authenticated', 'public.cfs_charge_gst()', 'execute') and not has_function_privilege('anon', 'public.cfs_charge_gst()', 'execute')
union all select 'it is marked as run', exists (select 1 from public._functions_before where migration = 3918 and signature = '(done)');
