-- Undo 2800: put Chitra, Dhananjay and Sudarshan's ticks back as they were before the access plan re-tick.
delete from public.access_grants where user_id in ('0137b53c-1264-43df-82ca-938a564fc977','8b16fab2-7df4-442e-adf7-4275c75bc2cd','be7d3715-3883-4584-82d2-323e96d64cc8');
insert into public.access_grants select * from public._access_2800_before;
