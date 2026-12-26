-- 3384 (RKS audit F192). Enquiries: the day to call the customer next, the day the quoted rate is valid till, and one rate for each container type. The rate of
-- a type stands in the enquiry's own container lines (containers: type, n, rate), so nothing else changes. Admin only, as the table always was. The quoted
-- rate used by the reports is the first line's rate. Kinetic's enquiries work as before: the new boxes are optional.
alter table public.enquiries add column if not exists next_call_on date;
alter table public.enquiries add column if not exists valid_till date;
do $m$
declare b text := pg_get_functiondef('public.enquiries_before_write()'::regprocedure); t text := '  new.updated_at := now();';
begin
  if (length(b) - length(replace(b, t, ''))) / length(t) <> 1 then raise exception '3384: enquiries_before_write has changed'; end if;
  insert into public._functions_before (migration, signature, body) values (3384, 'public.enquiries_before_write()', b) on conflict do nothing;
  execute replace(b, t, '  -- 3384: a decided enquiry needs no call; a rate cannot end before the day of the enquiry; a rate per type is a number
  if new.status <> ''Open'' then new.next_call_on := null; end if;
  if new.valid_till < new.enquiry_date then raise exception ''The rate cannot be valid till a day before the enquiry.'' using errcode = ''restrict_violation''; end if;
  if exists (select 1 from jsonb_array_elements(new.containers) x where jsonb_typeof(x -> ''rate'') not in (''number'', ''null'') or (jsonb_typeof(x -> ''rate'') = ''number'' and (x ->> ''rate'')::numeric < 0)) then
    raise exception ''A rate per container must be a number, 0 or more.'' using errcode = ''restrict_violation''; end if;
' || t);
end $m$;
