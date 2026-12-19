-- Undo 2191: not possible. The removed alerts were page errors (still in client_errors), "Payment marked paid"
-- (the paid date is on each invoice) and repeated BL checks (each check is still in bl_checks).
select 'nothing to undo' as note;
