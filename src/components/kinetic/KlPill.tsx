import type { ReactNode } from 'react'
import type { Tone } from '../../lib/rksMnr'

const PILL: Record<Tone, string> = { red: 'bg-chip-hold-bg text-chip-hold-fg', amber: 'bg-chip-customs-bg text-chip-customs-fg', green: 'bg-chip-delivered-bg text-chip-delivered-fg', grey: 'bg-surface-head text-text-2' }
export const KlPill = ({ tone, children }: { tone: Tone; children: ReactNode }) => <span className={`inline-flex min-h-6 items-center whitespace-nowrap rounded-full px-2.5 text-[12px] font-semibold ${PILL[tone]}`}>{children}</span>
