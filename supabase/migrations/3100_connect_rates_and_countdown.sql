/* Siddharth, 24 Dec: "add 3,4". Connects 3090 to the purchase list, the MNR and Empty offloading lists, the alerts and the bell. */
create or replace function pg_temp.swap(p_fn regprocedure, p_old text, p_new text) returns void language plpgsql as $$
declare d text := pg_get_functiondef(p_fn);
begin
  if (length(d) - length(replace(d, p_old, ''))) / length(p_old) <> 1 then raise exception 'swap % : %', p_fn, left(p_old, 60); end if;
  execute replace(d, p_old, p_new);
end $$;
select pg_temp.swap('public.purchase_docs_list(uuid,uuid,uuid,boolean)', '''buy_note'', case when public.is_admin()', '''rate_notes'', case when (v_open or d.uploaded_by = auth.uid()) and p.n = 0 and d.created_at > now() - interval ''45 days'' then to_jsonb(public._line_charge_notes(v_t, d.vendor, d.inv_read -> ''charges'', d.ff_shipment_id, d.booking_id, d.id, d.created_at, true)) end,
      ''buy_note'', case when public.is_admin()');
/* the container's own last day from the DO comes before the one worked out from free days */
select pg_temp.swap('public.rks_mnr_boxes()', 'd.free_ends_on, d.days_left, d.over_days,', 'coalesce(c.return_by, d.free_ends_on),
         case when c.return_by is null then d.days_left else c.return_by - coalesce(c.empty_dropoff_on, (now() at time zone ''Asia/Kolkata'')::date) end,
         case when c.return_by is null then d.over_days else greatest(0, coalesce(c.empty_dropoff_on, (now() at time zone ''Asia/Kolkata'')::date) - c.return_by) end,');

/* containers still out whose last day is near or past, one row per booking and day; cost from the line's slabs when they are entered */
create or replace function public._return_due(p_tenant uuid, p_within int) returns table (ff_id uuid, ref text, customer text, line text, day date, left_days int, n int, nos text, per_day numeric, currency text) language sql stable security definer set search_path to 'public' as $$
  with t as (select (now() at time zone 'Asia/Kolkata')::date d),
  o as (select f.id, f.ref, f.customer_name, f.line_name, c.return_by, c.return_by - t.d l, c.container_no, sl.rate, sl.currency cur
          from public.ff_shipments f cross join t join public.ff_containers c on c.ff_shipment_id = f.id
          left join lateral (select s.rate, s.currency from public.line_detention_slabs s where s.tenant_id = f.tenant_id and lower(trim(s.line_name)) = lower(trim(f.line_name)) and greatest(1, t.d - c.return_by + 1) between s.from_day and coalesce(s.to_day, 100000)
                               and (s.size = 'ALL' or left(btrim(coalesce(c.size_type, '')), 2) = left(s.size, 2)) order by s.from_day limit 1) sl on true
         where f.tenant_id = p_tenant and f.booking_type = 'Import' and f.deleted_at is null and f.parent_id is null and not coalesce(f.is_test, false) and not coalesce(f.lc_closed, false) and f.closed_at is null
           and c.return_by is not null and coalesce(c.empty_dropoff_on, c.empty_return_on) is null and c.return_by - t.d <= p_within)
  select id, ref, customer_name, line_name, return_by, l, count(*)::int, string_agg(container_no, ', ' order by container_no), sum(rate), min(cur) from o group by 1, 2, 3, 4, 5, 6
$$;
revoke execute on function public._return_due(uuid, int) from public, anon, authenticated;
select pg_temp.swap('public.rks_alerts()', 'and d.returned_on is null and d.days_left is not null and d.days_left <= 3', 'and d.returned_on is null and d.days_left is not null and d.days_left <= 3
       and not exists (select 1 from public.ff_containers rc where rc.ff_shipment_id = d.ff_id and rc.return_by is not null and rc.empty_dropoff_on is null)
    union all
    select ''free_days_ending'', case when g.left_days < 0 then ''red'' else ''amber'' end,
           g.n || case when g.n = 1 then '' container'' else '' containers'' end || case when g.left_days < 0 then '' past the last day on '' when g.left_days = 0 then '' must go back today on '' else '' to return in '' || g.left_days || '' day(s) on '' end || g.ref,
           ''Last day '' || to_char(g.day, ''DD Mon YYYY'') || case when g.left_days < 0 then '', '' || -g.left_days || '' day(s) over'' else '''' end || '': '' || case when length(g.nos) > 140 then left(g.nos, 140) || ''…'' else g.nos end
             || case when g.per_day > 0 and public.acc_gate(''agents.agreement.view'', false) then ''. Detention about '' || g.currency || '' '' || public._inr_text(g.per_day) || '' a day'' else '''' end,
           ''/mnr-tracking/'' || g.ff_id, ''rb-'' || g.ff_id || ''-'' || g.day || ''-'' || case when g.left_days < 0 then ''o'' when g.left_days = 0 then ''0'' else ''2'' end
      from public._return_due(v_ten, 2) g where v_ops');
select pg_temp.swap('public.rks_alerts()', 'coalesce(c.empty_dropoff_on, c.empty_return_on) is null))', 'coalesce(c.empty_dropoff_on, c.empty_return_on) is null and c.return_by is null))');
select pg_temp.swap('public.free_day_warnings()', 'where d.discharged_on is not null and d.free_days is not null', 'where d.discharged_on is not null and d.free_days is not null
         and not exists (select 1 from public.ff_containers rc where rc.ff_shipment_id = d.ff_id and rc.return_by is not null and rc.empty_dropoff_on is null)');
select pg_temp.swap('public.free_day_warnings()', E'    end loop;\n  end loop;\n  return n;', E'    end loop;\n    for r in select * from public._return_due(t.id, 2) g where g.left_days >= -2 loop
      v_stage := case when r.left_days > 0 then ''2'' when r.left_days = 0 then ''0'' else ''o'' end;
      insert into public.alert_log (kind, key) values (''return_by'', r.ff_id::text || '':'' || r.day || '':'' || v_stage) on conflict do nothing;
      if not found then continue; end if;
      v_type := case when v_stage = ''o'' then ''detention_started'' else ''free_days_ending'' end;
      v_title := r.n || case when r.n = 1 then '' container'' else '' containers'' end || case v_stage when ''2'' then '' to return in '' || r.left_days || case when r.left_days = 1 then '' day: '' else '' days: '' end when ''0'' then '' must go back today: '' else '' past the last day: '' end || r.ref;
      v_body := coalesce(r.customer, '''') || '' · last day '' || to_char(r.day, ''DD Mon YYYY'') || '' · '' || left(r.nos, 200);
      for v_user in select m.user_id from public.memberships m where m.tenant_id = t.id and public.holds_staff(m.user_id, m.tenant_id, ''rb.lifecycle.use'') loop
        perform public.notify_user(t.id, v_user.user_id, v_type, v_title, v_body, ''/mnr-tracking/'' || r.ff_id); n := n + 1;
      end loop;
    end loop;\n  end loop;\n  return n;');
