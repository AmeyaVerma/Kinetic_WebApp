# No glow behind menus and pop-ups (RKS + Fedrex) — Siddharth, 20 Dec

Ask: "remove the glow back thing from the entire RKS or Fedrex ERP" (profile menu screenshot).

Cause: floating panels use Tailwind `shadow-card` (= `--sh`, which glass.css / fedrex-glass.css set to
`0 1px 2px …, 0 8px 24px …`), `shadow-lg`, `shadow-xl` or custom `shadow-[0_12px_40px…]`. The 24–40 px blur reads as a glow.

Fix: one central file, `src/styles/no-glow.css`, imported last in `src/main.tsx`.
- Light mode: any floating panel (`.absolute`, `.fixed`, `role=menu|listbox|dialog|tooltip`) with a shadow class, and any element
  with `shadow-lg|xl|2xl|shadow-[…]`, gets `0 1px 3px rgba(15,23,42,.10)`. Panels keep their own border.
- Dark mode: no shadow on those.
- Excluded: `.sd-auth` (sign-in page and company picker), the Paid sidebar (stays no shadow), Kinetic (no data-tenant match).
- Cards that sit in the page keep their soft card shadow.

Guard: `tests/layout/no-glow.test.mjs` (in `npm run check`).
