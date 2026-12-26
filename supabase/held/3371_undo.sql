-- Undo of 3371: Seema back on the full view at RKS (the old value was false).
update public.memberships set simple_view = false where user_id = '75e73303-a118-4169-a636-e74549d5e03e' and tenant_id = '1aca8f16-a17c-4a99-96a9-a67302d0a430';
