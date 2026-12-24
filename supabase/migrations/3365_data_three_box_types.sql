-- 3365 DATA (F84): the container type on the rates of three RKS bookings, 20GP' to 20GP. Nothing else on the rows changes, no rate is touched.
--   RKSF2627000036  60f74c80-bbac-4f0f-b674-56de3941a51d  was 20GP'
--   RKSF2627000048  1efe8948-8b1b-435c-90a5-93c1275b326a  was 20GP'
--   RKSF2627000049  e1578f8e-6d2b-4332-82d1-8b227bb5e165  was 20GP'
update public.ff_agent_rates set container_type = '20GP' where container_type = '20GP''' and id in ('60f74c80-bbac-4f0f-b674-56de3941a51d', '1efe8948-8b1b-435c-90a5-93c1275b326a', 'e1578f8e-6d2b-4332-82d1-8b227bb5e165');
