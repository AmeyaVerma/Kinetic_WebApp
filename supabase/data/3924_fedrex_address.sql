-- 3924_fedrex_address (Siddharth, 31 Dec 2026: "remove opp gundecha enclave from address for fedrex"; office PIN 400076, 30 Dec). Run as one transaction.
-- Two saved texts of Fedrex: the head office that prints on its papers and the company address in Settings. Nothing else, no other company. Stops if either is not as it was on 31 Dec.
-- Undo: 3924_fedrex_address_undo.sql.
set local lock_timeout = '5s';
do $a$
declare t uuid := '20a3e5df-6695-4991-9d50-5f7cadbd57f8'; n int;
begin
  update public.cfs_config set value = 'Crescent Business Square, Office No. 1009, 10th Floor, Kherani Road, Saki Naka, Andheri (East), Mumbai, Maharashtra, 400076', updated_at = now()
   where tenant_id = t and key = 'head_office' and value = 'Crescent Business Square, Office No. 1009, 10th Floor, opp. Gundecha Enclave, Kherani Road, Saki Naka, Andheri (East), Mumbai, Maharashtra, 400072';
  get diagnostics n = row_count; if n <> 1 then raise exception 'The head office is not as it was on 31 Dec. Nothing was changed.'; end if;
  update public.company_settings set corporate_address = 'Crescent Business Square, Office No. 1009, 10th floor, Kherani Road, Saki Naka, Mumbai 400076'
   where tenant_id = t and corporate_address = 'Crescent Business Square, Office No. 1009, 10th floor, opp. Gundecha Enclave, Kherani Road, Saki Naka, Mumbai 400076';
  get diagnostics n = row_count; if n <> 1 then raise exception 'The company address is not as it was on 31 Dec. Nothing was changed.'; end if;
end $a$;
