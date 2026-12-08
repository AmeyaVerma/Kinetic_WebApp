/** Import / Export badge. Tinted capsule with readable text in light and dark (same tokens as Pill). */
export function DirectionBadge({ type, small = false }: { type?: string | null; small?: boolean }) {
  if (type !== 'Import' && type !== 'Export') return null
  const tone = type === 'Import' ? 'bg-infs text-inf' : 'bg-oks text-ok'
  return (
    <span className={`inline-block whitespace-nowrap rounded-full font-semibold ${small ? 'px-2 py-0.5 text-[10px]' : 'px-2.5 py-0.5 text-[11px]'} ${tone}`}>{type}</span>
  )
}
