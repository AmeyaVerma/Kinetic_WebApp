# Sign-in protection: what is switched on by hand

Order matters. Each step is tried with one login in a private window before the next.

1. **Our own check (free).** After SQL 4006 is live: Supabase > Authentication > Hooks > Customize Access Token (JWT) Claims > Postgres function `public.hook_access_token`.
   From then on a password sign-in works only through our login page, where five wrong passwords lock the login for 15 minutes.
   Back: switch the hook off. Always switch it off before running `4006_undo.sql`.
2. **Robot check (free, Cloudflare Turnstile).** This is what slows down password guesses sent straight to the sign-in service.
   a. Cloudflare > Turnstile > add a widget for `shippingdesk.in`, mode Managed. It gives a site key (public) and a secret key.
   b. Vercel > project > Environment variables > `VITE_TURNSTILE_SITE_KEY` = the site key, Production, then deploy again.
   c. Only when the site is out with the key: Supabase > Authentication > Bot and Abuse Protection > CAPTCHA, Turnstile, the secret key.
   c before b locks everybody out. Back: switch the CAPTCHA off in Supabase first, then take the key out of Vercel.

Not used: the "Password Verification Attempt" hook (`hook_password_verification_attempt`, SQL 0127) needs the Supabase Team plan.
