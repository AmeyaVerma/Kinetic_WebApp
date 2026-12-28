import type { ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import '../local/local.css'

/** The look of Local charges and the Terminal tariff (RKS and Kinetic) for the Fedrex rate pages: big cards to go in, a list beside one sheet, 20' and 40' side by side (Siddharth, 28 Dec 2026). */
export const money = (n: number | null | undefined) => (n == null ? '' : Number(n) === 0 ? 'Free' : Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 }))
export const None = () => <span className="text-mut"><span aria-hidden="true">–</span><span className="sr-only">Not set</span></span>
export const Rate = ({ n }: { n: number | null | undefined }) => (n == null ? <None /> : <>{money(n)}</>)

export function GoCard({ title, text, extra, onClick, id }: { title: string; text: string; extra?: ReactNode; onClick: () => void; id?: string }) {
  return (
    <button type="button" data-testid={id} onClick={onClick} className="fx-card m-rise flex min-h-[116px] w-full items-center gap-4 rounded-[16px] border border-line bg-card p-5 text-left shadow-card transition-colors hover:border-acc hover:bg-hov focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-acc">
      <span className="min-w-0 flex-1"><span className="block text-[18px] font-semibold text-ink">{title}</span><span className="mt-1 block text-[13.5px] text-mut">{text}</span>{extra}</span>
      <ChevronRight size={20} className="shrink-0 text-mut" aria-hidden />
    </button>)
}
export const Back = ({ children, onClick }: { children: ReactNode; onClick: () => void }) => <button type="button" className="mb-3 block min-h-6 text-[14px] font-semibold text-acc hover:underline" onClick={onClick}>{children}</button>

export function Part({ title, sub, children, className = '' }: { title: string; sub?: ReactNode; children: ReactNode; className?: string }) {
  return <section className={`rounded-[14px] border border-line bg-card p-4 ${className}`}><h3 className="text-[15.5px] font-semibold text-ink">{title}</h3>{sub && <p className="text-[13px] text-mut">{sub}</p>}<div className="mt-2 overflow-x-auto">{children}</div></section>
}
/** One table of rates: words on the left, money on the right. A row may give one cell for both sizes. */
export interface SheetRow { key: string; name: ReactNode; small?: string | null; cells: ReactNode[]; both?: boolean; any?: boolean }
export function RateRows({ head, rows }: { head: string[]; rows: SheetRow[] }) {
  return (
    <table className="lc-table"><thead><tr>{head.map((h, i) => <th key={h + i} scope="col" className={i ? 'r max-sm:!whitespace-normal' : ''}>{h}</th>)}</tr></thead>
      <tbody>{rows.map((r) => <tr key={r.key}><th scope="row" className="!whitespace-normal !text-[14px] !font-medium !text-ink">{r.name}{r.small && <span className="block text-[12px] font-normal text-mut">{r.small}</span>}</th>
        {r.both ? <td className="r whitespace-nowrap" colSpan={head.length - 1}>{r.cells[0]}{r.any && <span className="text-mut"> any size</span>}</td> : r.cells.map((c, i) => <td key={i} className="r whitespace-nowrap">{c}</td>)}</tr>)}</tbody></table>)
}
