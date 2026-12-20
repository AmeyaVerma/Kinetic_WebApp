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

## 20 Dec: "why is admin in a box, fix it"
- Cause: in no-glow.css the `:not(.sd-auth *)` part sat on its own line after the panel selector. The line break counts as a space, so the rule matched every element inside a menu, list or dialog, and each name, role and label got its own slim shadow, which looked like a box (company switcher rows, Admin line).
- Fix: `:not(.sd-auth *)` now sits on the panel selector itself. Only the floating panel gets the slim shadow; text inside it is plain. Same in dark (no stray `box-shadow: none` on everything inside dialogs).
- Applies to RKS and Fedrex (Kinetic never had the rule). Guarded by tests/layout/no-glow.test.mjs.
