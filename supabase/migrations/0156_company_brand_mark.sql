-- Sidebar brand (RKS first task): an optional wide mark per company, shown top-left in the sidebar with the company name.
-- It is a path in the existing private company-assets bucket. The bucket's read rule already lets a company's own
-- signed-in people read files in their company folder whose name starts "logo" (that is how the logo reaches the invoice
-- PDF), so the mark is stored as <company id>/logo-mark-<time>.png and needs no new storage rule.
-- The sidebar uses brand_mark_path if set, else logo_path, else an initials chip.
alter table public.company_settings add column if not exists brand_mark_path text;
comment on column public.company_settings.brand_mark_path is
  'Wide brand mark (no tagline) for the sidebar header, in company-assets as <company id>/logo-mark-<time>.png; falls back to logo_path.';
