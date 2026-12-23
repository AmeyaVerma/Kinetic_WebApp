-- Undo 3070: a delivery order is only filed, not read into the booking. Nothing saved from it is taken back.
revoke execute on function public.do_check(uuid, text, text, text[]), public.do_apply(uuid, date, int, jsonb) from authenticated;
