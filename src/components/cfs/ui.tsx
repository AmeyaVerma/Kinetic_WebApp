import { EmptyArt, type EmptyArtKind } from '../ui/Moments'
import { DateBox } from '../ui/DateInput'
import type { ReactNode, InputHTMLAttributes, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { useEffect, useRef } from 'react'
import { Link } from 'react-router-dom'
import { Download, Printer } from 'lucide-react'
import { useAccess } from '../../lib/access'
import { exportExcel, fmtDate, todayIso, useCfsUi, type Tone } from '../../lib/cfs/core'
import { printList } from '../../lib/cfs/printList'
import { Button } from '../ui/Button'
import { CountUp, useChangeClass } from '../ui/motionKit'
import { rowKeys } from '../../lib/tabArrows'

/** Fedrex screens use the RKS tokens only (bg-card, border-line, text-mut, bg-acc ...). These are thin wrappers so the screens stay short and identical. */

export const useCan = () => { const a = useAccess(); return (k: string) => a.can(k) }

const TONES: Record<Tone, string> = {
  green: 'bg-oks text-ok', amber: 'bg-was text-wa', red: 'bg-ers text-er', blue: 'bg-[#E6EEFB] text-[#1D4ED8] dark:bg-[#1E2A47] dark:text-[#93C5FD]', gray: 'bg-hov text-mut',
}
export function Chip({ tone = 'gray', children, dot = true }: { tone?: Tone; children: ReactNode; dot?: boolean }) {
  // RKS motion (Fedrex too, 20 Dec): a chip whose words change gives a small pop
  const pop = useChangeClass(typeof children === 'string' || typeof children === 'number' ? children : null)
  return <span className={`${pop} inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[12px] font-semibold ${TONES[tone]}`}>{dot && <span className="h-1.5 w-1.5 rounded-full bg-current" />}{children}</span>
}
export function Tag({ children }: { children: ReactNode }) { return <span className="rounded-[6px] bg-hov px-1.5 py-0.5 text-[11px] font-semibold text-mut">{children}</span> }

export function Card({ title, right, children, className = '', pad = true }: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <section className={`fx-card m-rise rounded-[16px] border border-line bg-card shadow-card ${className}`}>
      {(title || right) && <div className="flex items-center justify-between gap-3 px-5 pt-4"><h2 className="text-[15px] font-bold text-ink">{title}</h2><div className="text-[12.5px] text-mut">{right}</div></div>}
      <div className={pad ? 'p-5' : title || right ? 'pt-3' : ''}>{children}</div>
    </section>
  )
}

export function Tile({ label, value, sub, to, tone }: { label: string; value: ReactNode; sub?: ReactNode; to?: string; tone?: Tone }) {
  const body = (
    <div className={`fx-card fx-tile h-full rounded-[16px] border border-line bg-card p-5 shadow-card transition-colors hover:bg-hov ${to ? 'm-lift m-press' : ''}`}>
      <p className="text-[13.5px] text-mut">{label}</p>
      <p className={`mt-1.5 text-[32px] font-bold leading-none tracking-[-0.02em] ${tone === 'red' ? 'text-er' : tone === 'amber' ? 'text-wa' : 'text-ink'}`}><CountUp value={value} /></p>
      {sub && <p className="mt-2.5 text-[13px] text-mut">{sub}</p>}
    </div>
  )
  return to ? <Link to={to} className="block">{body}</Link> : body
}

export function Table({ head, children, empty, loading, art }: { head: ReactNode[]; children: ReactNode; empty?: string; loading?: boolean; /** a calm picture above the empty line */ art?: EmptyArtKind }) {
  const none = !loading && empty && !(Array.isArray(children) ? children.length : children)
  return (
    <div className="fx-card overflow-x-auto rounded-[16px] border border-line bg-card shadow-card">
      <table className="cfs-table w-full min-w-[640px] text-left text-[13.5px]">
        <thead><tr className="border-b border-line">{head.map((h, i) => <th key={i} scope="col" className="whitespace-nowrap px-4 py-3 text-[11.5px] font-semibold uppercase tracking-[0.06em] text-mut">{h}</th>)}</tr></thead>
        <tbody>{children}</tbody>
      </table>
      {loading && <p className="px-4 py-6 text-center text-sm text-mut">Loading…</p>}
      {none && <div className="px-4 py-8 text-center">{art && <EmptyArt kind={art} />}<p className="text-sm text-mut">{empty}</p></div>}
    </div>
  )
}
export const Tr = ({ children, onClick, red }: { children: ReactNode; onClick?: () => void; red?: boolean }) => (
  <tr onClick={onClick} {...rowKeys(onClick)} className={`border-b border-line last:border-0 ${onClick ? 'cursor-pointer hover:bg-hov focus-visible:bg-hov focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-acc' : ''} ${red ? 'bg-ers/40' : ''}`}>{children}</tr>
)
export const Td = ({ children, bold, right, mono, className = '' }: { children?: ReactNode; bold?: boolean; right?: boolean; mono?: boolean; className?: string }) => (
  <td className={`${className.includes('whitespace-normal') ? '' : 'whitespace-nowrap'} px-4 py-3 ${bold ? 'font-bold text-ink' : 'text-ink'} ${right ? 'text-right tabular-nums' : ''} ${mono ? 'font-mono text-[12.5px]' : ''} ${className}`}>{children}</td>
)

const inputCls = 'w-full rounded-[8px] border border-line bg-card px-3 py-2 text-[13.5px] text-ink placeholder:text-mut focus:border-acc focus:outline-none focus:ring-1 focus:ring-acc disabled:opacity-60'
// Siddharth 49/58/68: a date box is the shared DD/MM/YYYY box
// a box with its own width keeps it: "w-full" beside "w-[150px]" won before, and in a table the box shrank to two letters
const box = (c?: string) => (/(^|\s)w-\[/.test(c ?? '') ? `${inputCls.replace('w-full ', '')} ${c}` : `${inputCls} ${c ?? ''}`)
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => p.type === 'date'
  ? <DateBox {...p} value={p.value as string | undefined} defaultValue={p.defaultValue as string | undefined} className={box(p.className)} />
  : <input {...p} className={box(p.className)} />
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={box(p.className)} />
export const Area = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={box(p.className)} />
export function Lab({ label, children, wide }: { label: string; children: ReactNode; wide?: boolean }) {
  return <label className={`block ${wide ? 'sm:col-span-2' : ''}`}><span className="mb-1 block text-[12px] font-medium text-mut">{label}</span>{children}</label>
}

export function Pills<T extends string>({ items, value, onChange }: { items: { key: T; label: string; n?: number }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div className="mb-4 flex flex-wrap gap-2 [.pill-row_&]:mb-0">
      {items.map((i) => (
        <button key={i.key} type="button" aria-pressed={value === i.key} onClick={() => onChange(i.key)} className={`m-press rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors ${value === i.key ? 'border-acc bg-acc text-accink' : 'border-line bg-card text-ink hover:bg-hov'}`}>
          {i.label}{i.n !== undefined ? ` ${i.n}` : ''}
        </button>
      ))}
    </div>
  )
}

/** Excel and PDF exports that match the screen (the PDF is the browser's print of this screen). */
/** Excel and PDF of one list. Numbers stay numbers in Excel; the PDF prints rupees with commas and paise. `money` says which columns are rupees when the heading does not. */
export function ExportBar({ name, headers, rows, money, title = name }: { name: string; headers: string[]; rows: (string | number | null | undefined)[][]; money?: number[]; title?: string }) {
  const { cfs } = useCfsUi()
  const sub = `${cfs === 'all' ? 'All CFS' : `${cfs} CFS`} · ${rows.length} row${rows.length === 1 ? '' : 's'} · ${fmtDate(todayIso())}`
  const head = title.replace(/^fedrex-/, '').replace(/-/g, ' ').replace(/^./, (x) => x.toUpperCase())
  return (
    <>
      <Button variant="secondary" size="sm" onClick={() => exportExcel(name, headers, rows)}><Download size={14} /> Excel</Button>
      <Button variant="secondary" size="sm" onClick={() => printList(head, headers, rows, sub, money ? (_, i) => money.includes(i) : undefined)}><Printer size={14} /> PDF</Button>
    </>
  )
}

export function NoAccess({ what }: { what: string }) {
  return <div className="fx-card rounded-[16px] border border-line bg-card p-8 text-center text-sm text-mut">You do not have access to {what}. An Admin can tick it in Users and roles.</div>
}
export function Note({ children, tone = 'gray' }: { children: ReactNode; tone?: Tone }) {
  return <div className={`mb-4 rounded-[10px] px-4 py-2.5 text-[13px] ${TONES[tone]}`}>{children}</div>
}
export function ErrorLine({ msg }: { msg: string | null }) {
  // a long form is saved from the bottom and the message stands on top: go to it, so a refusal is never silent
  const at = useRef<HTMLParagraphElement>(null)
  useEffect(() => { if (msg) at.current?.scrollIntoView({ block: 'nearest' }) }, [msg])
  return msg ? <p ref={at} role="alert" className="mb-3 rounded-[8px] bg-ers px-3 py-2 text-[13px] text-er">{msg}</p> : null
}
