/** Bars grow from the bottom, one after another. The highlighted bar uses the full accent, the rest the soft one. */
export function BarChart({ data, highlight, height = 150 }: { data: { label: string; value: number }[]; highlight?: number; height?: number }) {
  const max = Math.max(1, ...data.map((d) => d.value))
  const hi = highlight ?? data.reduce((b, d, i) => (d.value > (data[b]?.value ?? -1) ? i : b), 0)
  return (
    <div className="flex items-end gap-2.5 px-5 pb-[26px] pt-2.5" style={{ height }} role="img" aria-label={data.map((d) => `${d.label} ${d.value}`).join(', ')}>
      {data.map((d, i) => (
        <div
          key={d.label}
          className={`bar-grow relative flex-1 rounded-t-[6px] ${i === hi ? 'bg-acc' : 'bg-accs'}`}
          style={{ height: `${Math.max(4, (d.value / max) * 100)}%`, animationDelay: `${i * 60}ms` }}
          title={`${d.label}: ${d.value}`}
        >
          <i className="absolute -bottom-[18px] left-0 right-0 text-center text-[10.5px] not-italic text-faint">{d.label}</i>
        </div>
      ))}
    </div>
  )
}
