/** Units an invoice line is billed in (Siddharth, 23 Dec: "let user change UOM, make a list ... include DAYS"). The code prints on the invoice. */
const UOMS: [code: string, name: string][] = [
  ['NOS', 'Numbers'], ['DAYS', 'Days'], ['CNT', 'Containers'], ['20GP', '20 ft'], ['40GP', '40 ft'], ['40HC', '40 ft high cube'], ['TEU', '20 ft equivalent'],
  ['BL', 'Per BL'], ['SHPT', 'Per shipment'], ['LS', 'Lumpsum'], ['KGS', 'Kilograms'], ['MTS', 'Metric tonnes'], ['CBM', 'Cubic metres'],
  ['PKG', 'Packages'], ['PCS', 'Pieces'], ['HRS', 'Hours'], ['SHIFT', 'Shifts'], ['TRIP', 'Trips'],
]

/** A unit already on the line that is not in the list (from a booking or an older invoice) stays as a choice. */
export function UomSelect({ value, onChange, className = '' }: { value: string; onChange: (uom: string) => void; className?: string }) {
  return (
    <select aria-label="Unit of measurement" data-testid="line-uom" value={value} onChange={(e) => onChange(e.target.value)} className={`rounded-input border border-line bg-surface px-1.5 py-1 text-heading focus:border-primary focus:outline-none ${className}`}>
      {!UOMS.some(([c]) => c === value) && <option value={value}>{value || 'Choose'}</option>}
      {UOMS.map(([c, n]) => <option key={c} value={c} title={n}>{c}</option>)}
    </select>
  )
}
