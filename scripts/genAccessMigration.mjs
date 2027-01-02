// A1: writes supabase/migrations_archive/0278_access_a1_catalogue_grants.sql from src/lib/accessCatalogue.ts and src/lib/rbac.ts, and the readable
// ACCESS_CATALOGUE.md for Ameya. Run: node scripts/genAccessMigration.mjs <notes folder for the md>
import { writeFileSync, readFileSync } from 'node:fs'
import { CATALOGUE, ADMIN_ONLY_FIXED } from '../src/lib/accessCatalogue.ts'
import { ROLE_MATRIX } from '../src/lib/rbac.ts'

const q = (s) => `'${String(s).replace(/'/g, "''")}'`
const notes = process.argv[2]

const matrixRows = []
for (const [role, mods] of Object.entries(ROLE_MATRIX)) for (const [m, a] of Object.entries(mods)) matrixRows.push(`(${q(role)}, ${q(m)}, ${q(a)})`)

const rules = [...new Set(CATALOGUE.flatMap((k) => [k.rks, k.kin]))]
const pages = [...new Set(CATALOGUE.map((k) => k.page))]
const rid = (r) => rules.indexOf(r)
const catLinesOld = CATALOGUE.map((k) => `(${q(k.key)}, ${q(k.company)}, ${pages.indexOf(k.page)}, ${q(k.label)}, ${q(k.kind)}, ${k.requires ? q(k.requires) : 'null'}, ${k.sort}, ${rid(k.rks)}, ${rid(k.kin)})`)
const catLines = CATALOGUE.map((k) => {
  if (k.label.includes('~') || k.key.includes('~')) throw new Error('tilde in ' + k.key)
  const derived = k.kind === 'use' ? k.key.replace(/\.use$/, '.view') : null
  if (k.kind === 'use' && !k.requires) throw new Error('use without a view: ' + k.key)
  if (k.kind === 'view' && k.requires) throw new Error('view that needs something: ' + k.key)
  const derivedCo = k.rks === '-' ? 'kinetic' : k.kin === '-' ? 'rks' : 'both'
  if (derivedCo !== k.company) throw new Error('company mismatch ' + k.key)
  return [k.key, k.label, pages.indexOf(k.page), rid(k.rks), rid(k.kin), k.requires && k.requires !== derived ? k.requires : ''].join('~')
})
const sql = `-- 0278 (A1, Admin/Staff access plan): the permission catalogue, the grant table, can(key), and shadow mode.
-- NOTHING CHANGES FOR ANY USER. No policy, screen or function that exists today is touched. This only ADDS:
--   access_catalogue     every page, tab, button and export (a key each, View or Use, the company it applies to)
--   access_legacy_rules  today's rule for each key (used only to fill grants and to prove old = new; dropped in A9)
--   access_grants        one row per person, per company, per key. Admin needs no rows.
--   can(key)             true for Admin, else the person's grant row (a Use also needs its View)
--   my_access()          the keys the signed-in person has (for the screens, from A2)
--   access_shadow_diff() Admin only: every place where today's answer and the grant disagree (should be empty)
-- and copies today's access (role defaults, tab ticks, sensitive items, role checks) into each staff member's grants.
begin;

create table public.access_catalogue (
  key text primary key,
  company text not null check (company in ('rks', 'kinetic', 'both')),
  page text not null,
  label text not null,
  kind text not null check (kind in ('view', 'use')),
  requires text references public.access_catalogue (key),
  sort int not null
);
alter table public.access_catalogue enable row level security;
revoke all on public.access_catalogue from anon, public;
grant select on public.access_catalogue to authenticated;
create policy "staff read access catalogue" on public.access_catalogue for select to authenticated using (auth.uid() is not null);

create table public.access_legacy_rules (
  key text primary key references public.access_catalogue (key),
  rks text not null,
  kin text not null
);
alter table public.access_legacy_rules enable row level security;
revoke all on public.access_legacy_rules from anon, public;
grant select on public.access_legacy_rules to authenticated;
create policy "admin reads legacy access rules" on public.access_legacy_rules for select to authenticated using (public.is_admin());

create table public.access_grants (
  tenant_id uuid not null references public.tenants (id),
  user_id uuid not null,
  key text not null references public.access_catalogue (key),
  granted_by text,
  granted_at timestamptz not null default now(),
  primary key (tenant_id, user_id, key)
);
create index access_grants_user on public.access_grants (user_id, tenant_id);
alter table public.access_grants enable row level security;
revoke all on public.access_grants from anon, public;
grant select on public.access_grants to authenticated;
create policy "own or admin reads access grants" on public.access_grants for select to authenticated
  using (tenant_id = public.auth_tenant_id() and (user_id = auth.uid() or public.is_admin()));

create temp table _rules (id int, rule text) on commit drop;
insert into _rules values ${rules.map((r, i) => `(${i}, ${q(r)})`).join(', ')};
create temp table _pages (id int, page text) on commit drop;
insert into _pages values ${pages.map((p, i) => `(${i}, ${q(p)})`).join(', ')};
-- The catalogue rows, one per line: key ~ label ~ page# ~ today-rule# RKS ~ today-rule# Kinetic ~ needs (blank = the same thing's View).
-- kind comes from the key's ending, company from which today-rules exist, sort from the line number.
create temp table _cat on commit drop as
  select split_part(l.line, '~', 1) as key, split_part(l.line, '~', 2) as label, split_part(l.line, '~', 3)::int as page,
         split_part(l.line, '~', 4)::int as rks, split_part(l.line, '~', 5)::int as kin, nullif(split_part(l.line, '~', 6), '') as needs, l.n::int as sort
    from unnest(string_to_array($cat$${catLines.join('\n')}$cat$, E'\n')) with ordinality as l(line, n);
insert into public.access_catalogue (key, company, page, label, kind, requires, sort)
  select c.key,
         case when r1.rule = '-' then 'kinetic' when r2.rule = '-' then 'rks' else 'both' end,
         p.page, c.label, case when c.key like '%.use' then 'use' else 'view' end,
         case when c.key like '%.use' then coalesce(c.needs, regexp_replace(c.key, '\.use$', '.view')) end, c.sort
    from _cat c join _pages p on p.id = c.page join _rules r1 on r1.id = c.rks join _rules r2 on r2.id = c.kin order by c.sort;
insert into public.access_legacy_rules (key, rks, kin)
  select c.key, r1.rule, r2.rule from _cat c join _rules r1 on r1.id = c.rks join _rules r2 on r2.id = c.kin;

-- The screen matrix (src/lib/rbac.ts ROLE_MATRIX), copied as it is today. It is what the sidebar uses at both companies.
create or replace function public.legacy_matrix(p_role text, p_module text) returns text
language sql immutable set search_path = public as $$
  select coalesce((select v.a from (values
${matrixRows.join(',\n')}
  ) v(r, m, a) where v.r = p_role and v.m = p_module), 'none')
$$;

-- The role lists of the existing can_*() helpers, as they are today.
create or replace function public.access_fn_roles(p_fn text) returns text[]
language sql immutable set search_path = public as $$
  select case p_fn
    when 'can_enter_vendor_bills' then array['admin','ops','finance']
    when 'can_read_accounts' then array['admin','finance','management']
    when 'can_read_ff' then array['admin','ops','finance','sales','documentation','management']
    when 'can_read_hr' then array['admin','hr','finance']
    when 'can_read_masters' then array['admin','ops','finance','sales','mnr','documentation','management']
    when 'can_read_mnr' then array['admin','ops','finance','mnr','documentation','management']
    when 'can_read_nvocc' then array['admin','ops','finance','sales','mnr','documentation','management']
    when 'can_write_accounts' then array['admin','finance']
    when 'can_write_documents' then array['admin','ops','sales','documentation']
    when 'can_write_ff' then array['admin','ops','sales']
    when 'can_write_hr' then array['admin','hr']
    when 'can_write_masters' then array['admin','ops','sales','documentation']
    when 'can_write_mnr' then array['admin','mnr']
    when 'can_write_nvocc' then array['admin','ops','sales']
    else null end
$$;

-- One word of a legacy rule, for a person in a company. tab_effective and sensitive_effective are the existing functions (role defaults + ticks).
create or replace function public.access_legacy_term(p_ten uuid, p_user uuid, p_role text, p_term text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare k text := split_part(p_term, ':', 1); a text := case when position(':' in p_term) > 0 then substr(p_term, position(':' in p_term) + 1) else '' end; r text[];
begin
  if p_role is null then return false; end if;
  if k = 'admin' then return p_role = 'admin'; end if;
  if k = 'any' then return true; end if;
  if k = 'roles' then return p_role = any (string_to_array(a, ',')); end if;
  if k = 'fn' then r := public.access_fn_roles(a); if r is null then raise exception 'unknown helper %', a; end if; return p_role = any (r); end if;
  if k = 'mx' then return public.legacy_matrix(p_role, a) <> 'none'; end if;
  if k = 'mxF' then return public.legacy_matrix(p_role, a) = 'full'; end if;
  if k = 'tabV' then return public.tab_effective(p_ten, p_user, p_role, a, false); end if;
  if k = 'tabE' then return public.tab_effective(p_ten, p_user, p_role, a, true); end if;
  if k = 'sens' then return public.sensitive_effective(p_ten, p_user, p_role, a, false); end if;
  if k = 'sensE' then return public.sensitive_effective(p_ten, p_user, p_role, a, true); end if;
  if k = 'appr' then return p_role = 'admin' or exists (select 1 from public.memberships m where m.user_id = p_user and m.tenant_id = p_ten and m.is_approver); end if;
  raise exception 'unknown legacy term %', p_term;
end $$;

-- Today's answer for one key: its rule for this company, and for a Use also the View it needs. Null = the key does not exist for this company.
create or replace function public.access_old(p_ten uuid, p_user uuid, p_role text, p_key text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare c record; v_rule text; t text;
begin
  select cat.requires, lr.rks, lr.kin into c from public.access_catalogue cat join public.access_legacy_rules lr on lr.key = cat.key where cat.key = p_key;
  if not found then raise exception 'unknown key %', p_key; end if;
  v_rule := case when public.ff_rules_tenant(p_ten) then c.rks else c.kin end;
  if v_rule = '-' then return null; end if;
  foreach t in array string_to_array(v_rule, '&') loop
    if not public.access_legacy_term(p_ten, p_user, p_role, t) then return false; end if;
  end loop;
  if c.requires is not null and not coalesce(public.access_old(p_ten, p_user, p_role, c.requires), false) then return false; end if;
  return true;
end $$;
revoke all on function public.access_legacy_term(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.access_old(uuid, uuid, text, text) from public, anon, authenticated;

-- The new answer for a person: Admin yes, else the grant row (a Use needs its View row too).
create or replace function public.access_new(p_ten uuid, p_user uuid, p_role text, p_key text) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare v_req text;
begin
  if p_role is null or p_role in ('customer', 'agent') then return false; end if;
  select requires into v_req from public.access_catalogue where key = p_key;
  if not found then return false; end if;
  if p_role = 'admin' then return true; end if;
  if not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = p_key) then return false; end if;
  if v_req is not null and not exists (select 1 from public.access_grants g where g.tenant_id = p_ten and g.user_id = p_user and g.key = v_req) then return false; end if;
  return true;
end $$;
revoke all on function public.access_new(uuid, uuid, text, text) from public, anon, authenticated;

-- THE check. Every rule from A3 on asks this and nothing else. A key that is not in the catalogue is refused for everyone, so a typo cannot open anything.
create or replace function public.can(p_key text) returns boolean
language plpgsql stable security definer set search_path = public as $$
begin
  if auth.uid() is null then return false; end if;
  return public.access_new(public.auth_tenant_id(), auth.uid(), public.auth_role(), p_key);
end $$;
revoke all on function public.can(text) from public, anon;
grant execute on function public.can(text) to authenticated;

create or replace function public.my_access() returns table (key text) language sql stable security definer set search_path = public as $$
  select c.key from public.access_catalogue c where auth.uid() is not null and public.can(c.key) order by c.sort
$$;
revoke all on function public.my_access() from public, anon;
grant execute on function public.my_access() to authenticated;

-- Shadow mode: every key where today's answer and the grants disagree, for every staff member of the company the Admin is in. Empty = identical.
create or replace function public.access_shadow_diff() returns table (user_id uuid, person text, role text, key text, today_answer boolean, grant_answer boolean)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Admins only' using errcode = 'insufficient_privilege'; end if;
  return query
    select m.user_id, p.name, m.role, c.key, public.access_old(m.tenant_id, m.user_id, m.role, c.key), public.access_new(m.tenant_id, m.user_id, m.role, c.key)
      from public.memberships m join public.profiles p on p.id = m.user_id cross join public.access_catalogue c
     where m.tenant_id = public.auth_tenant_id() and m.role not in ('admin', 'customer', 'agent')
       and public.access_old(m.tenant_id, m.user_id, m.role, c.key) is not null
       and public.access_old(m.tenant_id, m.user_id, m.role, c.key) is distinct from public.access_new(m.tenant_id, m.user_id, m.role, c.key);
end $$;
revoke all on function public.access_shadow_diff() from public, anon;
grant execute on function public.access_shadow_diff() to authenticated;

-- Fill: each staff member gets a grant row for every key that is true for them today. Admins get none (they pass every check).
insert into public.access_grants (tenant_id, user_id, key, granted_by)
select m.tenant_id, m.user_id, c.key, 'A1: copy of access as it was on 8 Dec 2026'
  from public.memberships m cross join public.access_catalogue c
 where m.role not in ('admin', 'customer', 'agent')
   and public.access_old(m.tenant_id, m.user_id, m.role, c.key) is true;

commit;
`
writeFileSync(new URL('../supabase/migrations_archive/0278_access_a1_catalogue_grants.sql', import.meta.url), sql)

if (notes) {
  const byPage = new Map()
  for (const k of CATALOGUE) { if (!byPage.has(k.page)) byPage.set(k.page, []); byPage.get(k.page).push(k) }
  const co = { rks: 0, kinetic: 0, both: 0 }; CATALOGUE.forEach((k) => co[k.company]++)
  let md = `# Access catalogue (A1, 8 Dec 2026)\n\nEvery page, tab, button and export that shows or changes data, one key each. **${CATALOGUE.length} keys** (${co.both} for both companies, ${co.rks} RKS only, ${co.kinetic} Kinetic only). There are **no group ticks**: each master, each tab and each approval type is its own key.\n\n- **View** = see it. **Use** = do it (create, edit, send, upload, archive, export). A Use always needs its View (column "needs").\n- **Admin** passes every key without ticks. A new staff member gets nothing until Admin ticks.\n- "Today" shows who has it today (the rule used to copy today's access into the grants). \`-\` = does not exist for that company.\n- Personal settings (own password, own devices, own 2FA, own preferences, theme, notification preferences) are always allowed and are not keys.\n\n## Always Admin only (never tickable, not in the list below)\n${ADMIN_ONLY_FIXED.map((x) => `- ${x}`).join('\n')}\n\n## Rule words used in the "Today" column\n- \`admin\` only the Admin role · \`any\` any staff · \`roles:a,b\` those roles · \`fn:can_x\` the existing database check can_x() · \`mx:module\` / \`mxF:module\` the sidebar matrix lets the role see / fully use the module · \`tabV:t\` / \`tabE:t\` the tab tick View / Edit (RKS) · \`sens:i\` / \`sensE:i\` the Sensitive item View / Edit · \`appr\` Admin or marked approver.\n\n`
  for (const [page, ks] of byPage) {
    md += `## ${page}\n\n| Key | Label | Co. | Kind | Needs | Today RKS | Today Kinetic |\n|---|---|---|---|---|---|---|\n`
    for (const k of ks) md += `| \`${k.key}\` | ${k.label} | ${k.company} | ${k.kind} | ${k.requires ? `\`${k.requires}\`` : ''} | \`${k.rks}\` | \`${k.kin}\` |\n`
    md += '\n'
  }
  writeFileSync(`${notes}/ACCESS_CATALOGUE.md`, md)
}
console.log('keys', CATALOGUE.length, 'sql bytes', sql.length)

// ── The proof (rolled back): the migration body, then old = new for every staff member and key, with the REAL old functions under each person's own session.
const body = sql.replace(/^begin;\n/m, '').replace(/\ncommit;\n$/, '\n')
const proof = `-- name: 0278_proof
-- Proof for 0278, rolled back. The migration body runs first, then for EVERY staff member (RKS and Kinetic) and EVERY key that exists for their company:
-- today's answer computed with the REAL existing functions under that person's own session (has_tab, has_tab_edit, has_sensitive, can_*(), is_approver)
-- is compared with can(key). Then Admin, a typo key, a non-Admin shadow call, and the people shut out today (pending notice, KYC, suspended).
${body}
create or replace function public.zz_rule(p_key text, p_ten uuid) returns text language sql stable security definer set search_path = public as $z$
  select case when public.ff_rules_tenant(p_ten) then rks else kin end from public.access_legacy_rules where key = p_key $z$;
-- the REAL old functions, one rule at a time, as whoever is signed in
create or replace function public.zz_real(p_rule text) returns boolean language plpgsql stable set search_path = public as $z$
declare t text; v boolean; r text := public.auth_role();
begin
  foreach t in array string_to_array(p_rule, '&') loop
    v := case split_part(t, ':', 1)
      when 'admin' then r = 'admin'
      when 'any' then r is not null
      when 'roles' then r = any (string_to_array(substr(t, 7), ','))
      when 'mx' then public.legacy_matrix(r, substr(t, 4)) <> 'none'
      when 'mxF' then public.legacy_matrix(r, substr(t, 5)) = 'full'
      when 'tabV' then public.has_tab(substr(t, 6))
      when 'tabE' then public.has_tab_edit(substr(t, 6))
      when 'sens' then public.has_sensitive(substr(t, 6), false)
      when 'sensE' then public.has_sensitive(substr(t, 7), true)
      when 'appr' then public.is_approver()
      when 'fn' then (case substr(t, 4)
        when 'can_enter_vendor_bills' then public.can_enter_vendor_bills() when 'can_read_accounts' then public.can_read_accounts() when 'can_read_ff' then public.can_read_ff()
        when 'can_read_hr' then public.can_read_hr() when 'can_read_masters' then public.can_read_masters() when 'can_read_mnr' then public.can_read_mnr()
        when 'can_read_nvocc' then public.can_read_nvocc() when 'can_write_accounts' then public.can_write_accounts() when 'can_write_documents' then public.can_write_documents()
        when 'can_write_ff' then public.can_write_ff() when 'can_write_hr' then public.can_write_hr() when 'can_write_masters' then public.can_write_masters()
        when 'can_write_mnr' then public.can_write_mnr() when 'can_write_nvocc' then public.can_write_nvocc() else null end)
      else null end;
    if v is null then raise exception 'unreadable term %', t; end if;
    if not v then return false; end if;
  end loop;
  return true;
end $z$;
grant execute on function public.zz_rule(text, uuid) to authenticated;
grant execute on function public.zz_real(text) to authenticated;

do $proof$
declare
  m record; c record; v_rule text; v_old boolean; v_new boolean;
  v_pairs int; v_true int; v_bad int; v_report text := ''; v_bads text; v_total_bad int := 0;
  v_cat int; v_admin_n int; v_shut text := ''; v_x int; v_me uuid;
begin
  select count(*) into v_cat from public.access_catalogue;
  v_report := 'catalogue=' || v_cat || E'\\n';

  -- people shut out today stay shut out (checked BEFORE the proof makes them Active)
  for m in select mm.user_id, mm.tenant_id, mm.role, p.name, p.status from public.memberships mm join public.profiles p on p.id = mm.user_id
            where mm.role not in ('admin','customer','agent') and (p.status <> 'Active' or public.data_use_pending(mm.user_id)) loop
    update public.profiles set active_tenant_id = m.tenant_id where id = m.user_id;
    perform set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into v_x from public.access_catalogue c2 where public.can(c2.key);
    reset role;
    v_shut := v_shut || m.name || ' (' || m.status || ', ' || m.role || ') can() true for ' || v_x || ' keys' || E'\\n';
  end loop;
  v_report := v_report || 'SHUT OUT BEFORE:' || E'\\n' || v_shut;

  -- make everyone Active and past the data-use notice INSIDE this rolled-back transaction, so their role-level answers can be compared too
  update public.profiles set status = 'Active' where id in (select user_id from public.memberships);
  insert into public.data_use_acceptances (user_id, tenant_id, version)
    select mm.user_id, mm.tenant_id, 'v1' from public.memberships mm join public.tenants tn on tn.id = mm.tenant_id and tn.name ilike 'rks%'
     where mm.role not in ('customer','agent') and not exists (select 1 from public.data_use_acceptances a where a.user_id = mm.user_id and a.tenant_id = mm.tenant_id and a.version = 'v1');

  for m in select mm.user_id, mm.tenant_id, mm.role, p.name, tn.name tname from public.memberships mm join public.profiles p on p.id = mm.user_id join public.tenants tn on tn.id = mm.tenant_id
            where mm.role not in ('admin','customer','agent') order by tn.name, mm.role, p.name loop
    update public.profiles set active_tenant_id = m.tenant_id where id = m.user_id;
    perform set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    v_pairs := 0; v_true := 0; v_bad := 0; v_bads := '';
    for c in select cat.key, cat.requires from public.access_catalogue cat order by cat.sort loop
      v_rule := public.zz_rule(c.key, m.tenant_id);
      v_new := public.can(c.key);
      if v_rule = '-' then
        if v_new then v_bad := v_bad + 1; v_bads := v_bads || ' ' || c.key || '(key does not exist for this company but is granted)'; end if;
        continue;
      end if;
      v_old := public.zz_real(v_rule) and (c.requires is null or coalesce(public.zz_real(public.zz_rule(c.requires, m.tenant_id)), false));
      v_pairs := v_pairs + 1;
      if v_new then v_true := v_true + 1; end if;
      if v_old is distinct from v_new then v_bad := v_bad + 1; v_bads := v_bads || ' ' || c.key || '(old=' || v_old::text || ',new=' || v_new::text || ')'; end if;
    end loop;
    reset role;
    v_total_bad := v_total_bad + v_bad;
    v_report := v_report || m.tname || ' | ' || m.name || ' (' || m.role || '): keys compared=' || v_pairs || ', granted=' || v_true || ', MISMATCHES=' || v_bad || case when v_bad > 0 then ' :' || left(v_bads, 700) else '' end || E'\\n';
  end loop;

  -- Admins: every key true without any row, a made-up key false, shadow function works
  for m in select distinct mm.user_id, mm.tenant_id, p.name from public.memberships mm join public.profiles p on p.id = mm.user_id where mm.role = 'admin' and p.name in ('Ameya', 'Siddharth Singh') loop
    update public.profiles set active_tenant_id = m.tenant_id where id = m.user_id;
    perform set_config('request.jwt.claims', json_build_object('sub', m.user_id, 'role', 'authenticated')::text, true);
    set local role authenticated;
    select count(*) into v_admin_n from public.access_catalogue c3 where public.can(c3.key);
    select count(*) into v_x from public.access_shadow_diff();
    v_report := v_report || 'ADMIN ' || m.name || ': can() true for ' || v_admin_n || ' of ' || v_cat || ' keys; made-up key=' || public.can('no.such.key')::text || '; shadow diff rows=' || v_x || E'\\n';
    reset role;
  end loop;

  select mm.user_id into v_me from public.memberships mm join public.profiles p on p.id = mm.user_id where mm.role = 'documentation' and p.name = 'Chitra Lad' limit 1;
  perform set_config('request.jwt.claims', json_build_object('sub', v_me, 'role', 'authenticated')::text, true);
  set local role authenticated;
  begin perform * from public.access_shadow_diff(); v_report := v_report || 'STAFF shadow call: NOT refused (BAD)' || E'\\n'; exception when insufficient_privilege then v_report := v_report || 'STAFF shadow call refused: ok' || E'\\n'; end;
  select count(*) into v_x from public.access_grants; v_report := v_report || 'STAFF sees grant rows: ' || v_x || ' (own only)' || E'\\n';
  select count(*) into v_x from public.access_legacy_rules; v_report := v_report || 'STAFF sees legacy rules: ' || v_x || ' (must be 0)' || E'\\n';
  reset role;
  select count(*) into v_x from public.access_grants; v_report := v_report || 'TOTAL grant rows=' || v_x || E'\\n';
  raise exception 'PROOF_RESULT: total mismatches=% %', v_total_bad, E'\\n' || v_report;
end $proof$;
`
writeFileSync(new URL('../supabase/proofs/0278_proof.sql', import.meta.url), proof)
console.log('proof bytes', proof.length)
