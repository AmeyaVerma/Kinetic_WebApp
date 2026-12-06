import type { ReactNode } from 'react'

export type PillTone = 'ok' | 'wa' | 'er' | 'in' | 'nu'

const TONES: Record<PillTone, string> = {
  ok: 'bg-oks text-ok',
  wa: 'bg-was text-wa',
  er: 'bg-ers text-er',
  in: 'bg-infs text-inf',
  nu: 'bg-hov text-mut',
}

/** Status pill: a tinted capsule with a dot. Tones: ok (done), wa (waiting), er (problem), in (moving), nu (nothing to say). */
export function Pill({ tone = 'nu', children, className = '' }: { tone?: PillTone; children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[11.5px] font-semibold ${TONES[tone]} ${className}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
      {children}
    </span>
  )
}
