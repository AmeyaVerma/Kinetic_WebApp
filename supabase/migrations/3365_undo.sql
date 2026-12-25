-- Undo of 3365_data_three_box_types.sql
update public.ff_agent_rates set container_type = '20GP''' where container_type = '20GP' and id in ('60f74c80-bbac-4f0f-b674-56de3941a51d', '1efe8948-8b1b-435c-90a5-93c1275b326a', 'e1578f8e-6d2b-4332-82d1-8b227bb5e165');
