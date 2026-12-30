import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

/** The rows of the MD view's cards (mockups 1 and 2): a bold line, a quiet line, and a mark or button at the right. The whole row opens its page. */
export function MdRow({ title, sub, end, to, onClick, testId }: { title: ReactNode; sub?: ReactNode; end?: ReactNode; to?: string; onClick?: () => void; testId?: string }) {
  const body = <>
    <span className="min-w-0 flex-1"><span className="block truncate text-[13.5px] font-semibold leading-5 text-text">{title}</span>{sub && <span className="block text-[12.5px] leading-[18px] text-text-muted">{sub}</span>}</span>
    {end && <span className="flex shrink-0 flex-wrap items-center justify-end gap-1">{end}</span>}
  </>
  const cls = 'flex min-h-[56px] w-full items-center gap-3 px-5 py-2 text-left no-underline max-md:px-4'
  return <li data-testid={testId}>{to ? <Link to={to} className={`${cls} hover:bg-accent-tint`}>{body}</Link> : onClick ? <button type="button" className={`${cls} hover:bg-accent-tint`} onClick={onClick}>{body}</button> : <div className={cls}>{body}</div>}</li>
}
export const MdRows = ({ children }: { children: ReactNode }) => <ul className="divide-y divide-border border-t border-border">{children}</ul>
export const MdNote = ({ children, bad }: { children: ReactNode; bad?: boolean }) => <p className={`border-t border-border px-5 py-5 text-[13px] ${bad ? 'text-danger' : 'text-text-muted'}`}>{children}</p>
export const MdWait = () => <div className="space-y-2 border-t border-border p-5" aria-busy="true"><span className="shimmer block h-9 rounded-chip" /><span className="shimmer block h-9 rounded-chip" /></div>
/** The word that looks like a button at the end of a row that opens as a whole. */
export const MdGo = ({ children }: { children: ReactNode }) => <span className="we-go inline-flex min-h-9 items-center rounded-btn bg-accent px-3.5 text-[13px] font-semibold text-accent-ink max-md:min-h-10">{children}</span>
/** One line of a "Booking at a glance" card: the name, and the answer at the right. */
export const MdFact = ({ k, children }: { k: ReactNode; children: ReactNode }) => (
  <div className="flex min-h-[44px] items-center justify-between gap-4 px-5 py-2 max-md:px-4"><dt className="shrink-0 text-[12.5px] text-text-muted">{k}</dt><dd className="flex min-w-0 flex-wrap items-center justify-end gap-x-2 gap-y-1 break-words text-right text-[13.5px] text-text">{children}</dd></div>
)
export const MdFacts = ({ children }: { children: ReactNode }) => <dl className="divide-y divide-border border-t border-border">{children}</dl>
