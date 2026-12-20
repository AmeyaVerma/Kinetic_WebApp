import type { ReactNode } from 'react'
import { useChangeClass } from './motionKit'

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
  // motion 21 (RKS): pops once when the status changes; the colour change eases
  const pop = useChangeClass(`${tone}|${typeof children === 'string' || typeof children === 'number' ? children : ''}`)
  return (
    <span className={`${pop} transition-colors duration-200 inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-[3px] text-[11.5px] font-semibold ${TONES[tone]} ${className}`}>
      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
      {children}
    </span>
  )
}
