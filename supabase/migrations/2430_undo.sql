-- Undo 2430: takes the Home card ticks away. Those three people go back to the staff Home.
delete from public.access_grants where key like 'home.card.%';
delete from public.access_items where key like 'home.card.%';
delete from public.access_catalogue where key like 'home.card.%';
