import { useCompanyBrand } from '../../lib/useCompanyBrand'

/**
 * Top-left of the sidebar: the ACTIVE company's brand, never a fixed one. Expanded: the wide mark (about 28 px high)
 * with the company name and "LOGISTICS ERP" under it. Collapsed: a 36 px chip with the company's initials. While the
 * mark loads, or when a company has none, an initials chip stands in, so the other company's brand is never shown.
 * The marks have dark letters, so in dark mode they sit on a white rounded chip.
 */
export function BrandMark({ collapsed }: { collapsed: boolean }) {
  const brand = useCompanyBrand()

  const chip = (
    <div
      className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-primary/30 bg-surface-2 text-xs font-bold tracking-wide text-primary"
      title={brand.shortName}
      aria-label={brand.shortName}
    >
      {brand.initials}
    </div>
  )

  if (collapsed) return <div className="flex justify-center px-3 pb-6 pt-6">{chip}</div>

  const text = (
    <div className="min-w-0 leading-tight">
      <p className="break-words font-display text-[15px] font-bold leading-snug tracking-wide text-heading">{brand.name}</p>
      <p className="text-[10px] font-medium tracking-[0.14em] text-muted">LOGISTICS ERP</p>
    </div>
  )

  if (brand.logoUrl) {
    return (
      <div className="px-5 pb-6 pt-6">
        <div className="mb-2 inline-flex items-center rounded-lg dark:bg-white dark:p-1.5">
          <img src={brand.logoUrl} alt={brand.shortName} className="h-7 max-w-[110px] object-contain object-left" />
        </div>
        {text}
      </div>
    )
  }

  return (
    <div className="flex items-center gap-2.5 px-5 pb-6 pt-6">
      {chip}
      {text}
    </div>
  )
}
