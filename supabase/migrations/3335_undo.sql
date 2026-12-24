-- undo 3335: the 19 test logins Active again (3330's trigger lets them sign in); the 5 that were suspended before stay suspended
select set_config('app.quiet_status', '1', false);
update public.profiles set status = 'Active' where status = 'Suspended' and id in (
  'e3884cda-ec1d-4e51-81f1-42579d537cb2',
  '9cf28fa8-1ea4-424c-ae1a-3d593e983c9e',
  '9de0f957-22ad-4b6a-b536-0f46ee399194',
  '0eb2e6f2-c692-4cb3-825f-6b42a863e90a',
  '4b51c1b4-977e-440a-93db-bc319152ec6f',
  '9b631ab9-7fc3-4ad6-8335-616d1e612bd9',
  'dc205bc0-d8e9-45f5-877f-458a85249679',
  '9b29b5be-2c4d-4474-a764-ea49ed7e91f1',
  '4d502a85-6b6e-42d2-86a8-42bfda6f7e70',
  '4273ffce-1928-44cc-ba33-556e63ed12fc',
  '1d167d9d-6df0-4bb8-8584-a1b6ebc43f0e',
  '95c09b4c-f4be-4fdb-9e15-5925e3d4d71a',
  '11e0e4a0-651f-4bba-81b5-b1992b179e4e',
  '13225ad3-39fd-4ad4-957e-ee370ddfe190',
  '5162ff1e-8b55-4515-b7c5-9353eddf723e',
  '09dd2d58-31fb-46be-ac6b-e0be37cf30f8',
  '00f57a01-8f14-473a-ab6b-414d97fc08ae',
  '0d60dd79-2915-4114-afb6-3ad9c6744bcf',
  '0e590192-4ba6-48c2-bf38-d0e497570dcd');
