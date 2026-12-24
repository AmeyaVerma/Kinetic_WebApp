-- Undo 3384: the rule goes; the two columns stay with what was typed.
do $u$ declare r record; begin for r in select body from public._functions_before where migration = 3384 loop execute r.body; end loop; end $u$;
delete from public._functions_before where migration = 3384;
