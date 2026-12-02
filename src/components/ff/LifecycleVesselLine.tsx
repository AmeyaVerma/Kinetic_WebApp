import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Ban, CheckCircle2, Flag } from 'lucide-react'
import { fmtDate } from '../../lib/dates'
import { useUiStore } from '../../store/useUiStore'
import type { LifecycleVesselStatus } from '../../lib/lifecycleVessel'

export interface LifecycleVesselLineProps {
  stepsDone: number
  totalSteps: number
  mode: 'sea' | 'air'
  status: LifecycleVesselStatus
  originLabel?: string
  destinationLabel?: string
  currentStepName?: string | null
  nextStepName?: string | null
  lastDate?: string | null
  holdReason?: string | null
  cancelledReason?: string | null
  overdueDays?: number | null
  onOverdueClick?: () => void
  /** Compact header variant (slightly tighter vertical padding). */
  compact?: boolean
  reducedMotion?: boolean
  celebrationsEnabled?: boolean
}

function usePrefersReducedMotion(): boolean {
  const [prefers, setPrefers] = useState(() =>
    typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
  )
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = () => setPrefers(mq.matches)
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [])
  return prefers
}

/**
 * 3D Isometric Berth-to-Berth + Bow Spray lifecycle progress component (Spec H1 & H3).
 * Opening a screen places the vessel immediately at stepsDone/totalSteps; sailing (1.2 s forward,
 * 1.6 s back) and water splashes under the hull trigger only when stepsDone changes after a save.
 */
export function LifecycleVesselLine({
  stepsDone,
  totalSteps,
  mode,
  status,
  originLabel,
  destinationLabel,
  currentStepName,
  nextStepName,
  lastDate,
  holdReason,
  cancelledReason,
  overdueDays,
  onOverdueClick,
  compact = false,
  reducedMotion,
  celebrationsEnabled,
}: LifecycleVesselLineProps) {
  const storeReduce = useUiStore((s) => s.reduceMotion)
  const storeCelebrate = useUiStore((s) => s.celebrationsEnabled)
  const theme = useUiStore((s) => s.theme)
  const sysReduce = usePrefersReducedMotion()

  const effectiveReduce = (reducedMotion ?? storeReduce) || sysReduce
  const effectiveCelebrate = celebrationsEnabled ?? storeCelebrate
  const dark = theme === 'dark'

  const target = totalSteps > 0 ? Math.min(1, Math.max(0, stepsDone / totalSteps)) : 0
  const [pos, setPos] = useState(target)
  const [splash, setSplash] = useState<{ env: number; phase: number; dir: 1 | -1 }>({
    env: 0,
    phase: 0,
    dir: 1,
  })
  const [tabHidden, setTabHidden] = useState(() => typeof document !== 'undefined' && document.hidden)

  const posRef = useRef(target)
  const prevDoneRef = useRef(stepsDone)
  const celebratedRef = useRef(totalSteps > 0 && stepsDone >= totalSteps)
  const stageRef = useRef<HTMLDivElement>(null)
  const flagRef = useRef<SVGGElement>(null)
  const rafRef = useRef<number | null>(null)

  useEffect(() => {
    const onVis = () => setTabHidden(document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])

  const fireConfetti = () => {
    if (effectiveReduce || !effectiveCelebrate || status === 'cancelled') return
    const host = stageRef.current
    const flag = flagRef.current
    if (!host || !flag) return
    const hr = host.getBoundingClientRect()
    const fr = flag.getBoundingClientRect()
    const x0 = fr.left - hr.left + 2
    const y0 = fr.top - hr.top + 8
    const colors = ['#047857', '#34D399', '#0284C7', '#F59E0B']
    for (let i = 0; i < 16; i++) {
      const bit = document.createElement('span')
      bit.style.cssText = `position:absolute;left:${x0}px;top:${y0}px;width:6px;height:9px;border-radius:1px;background:${colors[i % colors.length]};pointer-events:none;z-index:20;`
      host.appendChild(bit)
      const dx = -22 - Math.random() * 100
      const dy = -22 - Math.random() * 52
      const rot = (Math.random() - 0.5) * 380
      const anim = bit.animate(
        [
          { transform: 'translate3d(0,0,0) rotate(0deg)', opacity: 1 },
          { transform: `translate3d(${dx}px,${dy}px,0) rotate(${rot}deg)`, opacity: 1, offset: 0.55 },
          { transform: `translate3d(${dx * 1.15}px,${dy + 70}px,0) rotate(${rot * 1.4}deg)`, opacity: 0 },
        ],
        { duration: 1250, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      )
      anim.onfinish = () => bit.remove()
    }
  }

  useEffect(() => {
    const prev = prevDoneRef.current
    if (prev === stepsDone) {
      posRef.current = target
      setPos(target)
      return
    }
    const delta = stepsDone - prev
    prevDoneRef.current = stepsDone
    if (stepsDone < totalSteps) celebratedRef.current = false

    const dir: 1 | -1 = delta >= 0 ? 1 : -1
    const dur = effectiveReduce || status === 'cancelled' ? 0 : delta > 0 ? 1200 : 1600

    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    if (dur === 0 || Math.abs(target - posRef.current) < 0.0001) {
      posRef.current = target
      setPos(target)
      setSplash({ env: 0, phase: 0, dir })
      if (totalSteps > 0 && stepsDone >= totalSteps && !celebratedRef.current) {
        celebratedRef.current = true
        fireConfetti()
      }
      return
    }

    const from = posRef.current
    let t0: number | null = null
    const step = (ts: number) => {
      if (t0 === null) t0 = ts
      const t = Math.min(1, (ts - t0) / dur)
      const cur = from + (target - from) * (1 - Math.pow(1 - t, 3))
      posRef.current = cur
      setPos(cur)
      setSplash({ env: Math.sin(Math.PI * t), phase: ts * 0.015, dir })
      if (t < 1) {
        rafRef.current = requestAnimationFrame(step)
      } else {
        rafRef.current = null
        setSplash({ env: 0, phase: 0, dir })
        if (totalSteps > 0 && stepsDone >= totalSteps && !celebratedRef.current) {
          celebratedRef.current = true
          fireConfetti()
        }
      }
    }
    rafRef.current = requestAnimationFrame(step)
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [stepsDone, totalSteps, target, status, effectiveReduce]) // eslint-disable-line react-hooks/exhaustive-deps

  const pct = totalSteps > 0 ? Math.round((stepsDone / totalSteps) * 100) : 0
  const complete = totalSteps > 0 && stepsDone >= totalSteps && status !== 'cancelled'
  const dashPaused = effectiveReduce || tabHidden || status === 'hold' || status === 'cancelled' || complete

  // 3D Isometric Berth coordinates inside 600px viewBox
  const x = 44 + 512 * pos
  const bx = x - 6
  const hullMain = dark ? '#E2E8F0' : '#0F172A'
  const hullSide = dark ? '#94A3B8' : '#334155'
  const hullKeel = dark ? '#F87171' : '#B91C1C'
  const funnel = dark ? '#FB923C' : '#EA580C'
  const seaTop = mode === 'air' ? (dark ? '#334155' : '#CBD5E1') : dark ? 'rgba(14,165,233,0.24)' : '#BAE6FD'
  const seaSide = mode === 'air' ? (dark ? '#475569' : '#94A3B8') : dark ? 'rgba(56,189,248,0.34)' : '#0284C7'
  const craneStroke = dark ? '#7E91A8' : '#64748B'
  const danger = dark ? '#F87171' : '#DC2626'
  const dangerBg = dark ? 'rgba(239,68,68,0.20)' : '#FEE2E2'
  const warnFill = dark ? '#FBBF24' : '#F59E0B'
  const warnStroke = dark ? '#FCD34D' : '#B45309'
  const splashFill = dark ? '#E0F2FE' : '#FFFFFF'
  const splashRim = dark ? '#7DD3FC' : '#0284C7'

  // Splash animation values (zero when docked)
  const spEnv = status === 'cancelled' || effectiveReduce ? 0 : splash.env
  const s1 = Math.abs(Math.sin(splash.phase))
  const s2 = Math.abs(Math.cos(splash.phase * 1.3))
  const s3 = Math.abs(Math.sin(splash.phase * 1.7 + 1))

  const shipTitle =
    status === 'hold'
      ? `On hold${holdReason ? `: ${holdReason}` : ''}`
      : status === 'cancelled'
        ? `Cancelled${cancelledReason ? `: ${cancelledReason}` : ''}`
        : currentStepName
          ? `${currentStepName}${lastDate ? ` · ${fmtDate(lastDate)}` : ''}`
          : 'Not started'

  return (
    <div ref={stageRef} className="relative select-none">
      {/* Spec H1.1: Plain words above the progress line + screen-reader live announcement */}
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1" role="status" aria-live="polite">
        <div className="min-w-0">
          <p className="text-xs font-medium text-heading sm:text-[13px]">
            {stepsDone === 0 ? (
              <>
                <b>Step 0 of {totalSteps} done:</b> Not started
              </>
            ) : (
              <>
                <b>Step {stepsDone} of {totalSteps} done:</b> {currentStepName ?? 'Updated'}
                {lastDate ? <span className="ml-1.5 font-mono text-[11px] text-muted">({fmtDate(lastDate)})</span> : null}
              </>
            )}
          </p>
          <p
            className={`mt-0.5 flex flex-wrap items-center gap-1.5 text-xs ${
              status === 'hold' || status === 'cancelled'
                ? 'font-semibold text-accent-coral'
                : status === 'overdue'
                  ? 'font-semibold text-[#B45309] dark:text-[#FCD34D]'
                  : complete
                    ? 'font-semibold text-primary'
                    : 'text-muted'
            }`}
          >
            {status === 'hold' && (
              <>
                <Flag size={12} aria-hidden="true" />
                <span>On hold{holdReason ? `: ${holdReason}` : ''}</span>
              </>
            )}
            {status === 'cancelled' && (
              <>
                <Ban size={12} aria-hidden="true" />
                <span>Cancelled{cancelledReason ? `: ${cancelledReason}` : ''}</span>
              </>
            )}
            {status === 'overdue' && (
              <>
                <AlertTriangle size={12} aria-hidden="true" />
                {onOverdueClick ? (
                  <button type="button" onClick={onOverdueClick} className="underline hover:opacity-80">
                    Overdue {overdueDays ?? 7}d · Next: {nextStepName ?? 'Update lifecycle'}
                  </button>
                ) : (
                  <span>Overdue {overdueDays ?? 7}d · Next: {nextStepName ?? 'Update lifecycle'}</span>
                )}
              </>
            )}
            {status === 'normal' && complete && (
              <>
                <CheckCircle2 size={12} aria-hidden="true" />
                <span>Completed · All lifecycle steps done</span>
              </>
            )}
            {status === 'normal' && !complete && nextStepName && (
              <span>Next action: {nextStepName}</span>
            )}
          </p>
        </div>
        <span className="rounded-btn border border-line bg-surface-2 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-heading">
          {pct}%
        </span>
      </div>

      {/* Port-to-Port labels (kept in HTML so text stays crisp at 375px mobile) */}
      {(originLabel || destinationLabel) && (
        <div className="mt-2 flex items-center justify-between font-mono text-[11px] font-semibold uppercase tracking-wide text-muted">
          <span className="truncate">{originLabel || 'Origin'}</span>
          <span className="truncate">{destinationLabel || 'Destination'}</span>
        </div>
      )}

      {/* 3D Isometric Berth-to-Berth + Bow Spray SVG (decorative, hidden from screen readers) */}
      <svg
        viewBox={compact ? '0 14 600 104' : '0 8 600 112'}
        className={`block w-full h-auto overflow-visible ${compact ? 'mt-0.5' : 'mt-1'}`}
        aria-hidden="true"
      >
        {/* Origin & Destination 3D Port Cranes / Air Towers */}
        {mode === 'air' ? (
          <g stroke={craneStroke} strokeWidth="1.4" fill="none">
            <path d="M16,78 H24 V44 H14 Z" fill={craneStroke} fillOpacity="0.25" />
            <rect x="12" y="38" width="14" height="6" rx="1" fill="var(--surface)" />
            <path d="M566,78 H588 M577,78 V52" />
            <circle cx="577" cy="50" r="2.8" fill={craneStroke} />
          </g>
        ) : (
          <g stroke={craneStroke} strokeWidth="1.4" fill="none">
            <path d="M10,78 L15,36 L25,36 L30,78" />
            <line x1="6" y1="44" x2="44" y2="44" />
            <line x1="20" y1="36" x2="42" y2="44" />
            <path d="M568,78 L572,40 L582,40 L586,78" />
            <line x1="554" y1="48" x2="590" y2="48" />
          </g>
        )}

        {/* Extruded 2.5D Quay Blocks + Sea/Runway Slab */}
        <polygon points="14,76 44,76 38,88 8,88" fill={craneStroke} opacity="0.6" />
        <polygon points="556,76 588,76 582,88 550,88" fill={craneStroke} opacity="0.6" />
        <polygon points="44,76 556,76 550,88 38,88" fill={seaTop} />
        <polygon points="38,88 550,88 550,97 38,97" fill={seaSide} opacity="0.45" />

        {/* Completed progress fill along 3D sea slab */}
        {stepsDone > 0 && (
          <polygon
            points={`44,76 ${x.toFixed(1)},76 ${bx.toFixed(1)},88 38,88`}
            fill={status === 'cancelled' ? craneStroke : 'var(--primary)'}
            opacity={status === 'cancelled' ? 0.35 : 0.85}
          />
        )}

        {/* Quiet in-transit dashes ahead of vessel */}
        <line
          x1="44"
          y1="82"
          x2="556"
          y2="82"
          stroke={craneStroke}
          strokeWidth="2"
          strokeLinecap="round"
          className={`rks-transit-dash ${dashPaused ? 'rks-dash-paused' : ''}`}
        />

        {/* Harbour completion flag at destination berth */}
        {complete && (
          <g ref={flagRef} transform="translate(556,76)">
            <line x1="0" y1="0" x2="0" y2="-34" stroke="var(--heading)" strokeWidth="1.6" />
            <path d="M0,-34 L18,-28 L0,-22 Z" fill="var(--primary)" />
            <circle cx="0" cy="0" r="3" fill="var(--primary)" />
          </g>
        )}

        {/* Moving 3D Vessel + Dynamic Water Splash (only while moving) */}
        <g transform={`translate(${x.toFixed(2)},82)`}>
          <g transform="translate(0,-8)">
            <title>{shipTitle}</title>
            <g className={status === 'cancelled' ? 'opacity-35 grayscale' : ''}>
              {mode === 'air' ? (
                <g>
                  <ellipse cx="2" cy="14" rx="22" ry="3.2" fill={hullMain} opacity="0.14" />
                  <path
                    fill={hullSide}
                    d="M-21,-2 L-16,-12 L-11,-12 L-8,-3 L14,-5 Q23,-5 26,-1 Q22,2 13,2 L-15,3 Z"
                  />
                  <path
                    fill="var(--surface)"
                    stroke={hullMain}
                    strokeWidth="0.8"
                    d="M-15,-1 L14,-4 Q22,-4 25,-1 L13,0 L-14,1 Z"
                  />
                  <path fill="var(--primary)" d="M-3,-1 L-12,9 L-5,9 L7,-1 Z" />
                  <path fill={seaSide} d="M-1,-4 L-8,-10 L-3,-10 L6,-4 Z" />
                </g>
              ) : (
                <g>
                  <ellipse cx="0" cy="8" rx="28" ry="4" fill={seaSide} opacity="0.24" />
                  <path fill={hullKeel} d="M-25,2 L18,2 L26,-2 L24,4 L16,6 L-23,6 Z" />
                  <path fill={hullMain} d="M-26,-5 L16,-6 L28,-2 L25,2 L17,3 L-24,3 Z" />
                  <polygon fill={hullSide} points="-25,-5 16,-6 24,-3 18,-1 -23,-1" />
                  {/* 3D Bridge superstructure */}
                  <polygon
                    fill="var(--surface)"
                    stroke={hullMain}
                    strokeWidth="0.9"
                    points="-22,-5 -14,-6 -14,-16 -22,-15"
                  />
                  <polygon
                    fill={craneStroke}
                    fillOpacity="0.3"
                    stroke={hullMain}
                    strokeWidth="0.9"
                    points="-14,-6 -10,-3 -10,-13 -14,-16"
                  />
                  <rect x="-20" y="-13" width="5" height="2" fill={seaSide} opacity="0.75" />
                  <polygon fill={funnel} points="-18,-16 -14,-16 -14,-21 -18,-21" />
                  <line x1="-16" y1="-16" x2="-16" y2="-24" stroke={hullMain} strokeWidth="1" />
                  {/* 3D Container stacks */}
                  <polygon fill="var(--primary)" points="-9,-5 2,-5.5 2,-10.5 -9,-10" />
                  <polygon fill="var(--primary-hover)" points="2,-5.5 6,-3 6,-8 2,-10.5" />
                  <polygon fill={seaSide} points="-8,-10 1,-10.5 5,-8 -4,-7.5" />
                  <polygon fill="var(--primary)" points="4,-5.5 14,-6 14,-10 4,-9.5" />
                  <polygon fill="var(--primary-hover)" points="14,-6 18,-3.5 18,-7.5 14,-10" />
                  <polygon fill={warnFill} points="4,-9.5 13,-10 16.5,-7.8 7.5,-7.3" />
                </g>
              )}
            </g>

            {/* Water splash under hull (Sea) or wing wake (Air) — strictly while moving */}
            {spEnv > 0.01 && (
              <g opacity={Math.min(1, spEnv * 1.15).toFixed(2)}>
                {mode === 'air' ? (
                  <>
                    <path
                      d="M-22,2 Q-36,2 -50,7 M-20,-2 Q-34,-3 -46,1"
                      fill="none"
                      stroke={seaSide}
                      strokeWidth="1.6"
                      strokeLinecap="round"
                    />
                    <ellipse
                      cx="0"
                      cy="14"
                      rx={(14 + s1 * 12 * spEnv).toFixed(1)}
                      ry="2.2"
                      fill="none"
                      stroke={seaSide}
                      strokeWidth="1.2"
                    />
                  </>
                ) : (
                  <>
                    <path
                      d="M-30,6 Q-18,2 -6,6 Q6,2 18,6 Q26,3 33,6"
                      fill="none"
                      stroke={splashFill}
                      strokeWidth="2.6"
                      strokeLinecap="round"
                    />
                    <path
                      d="M-28,7 Q-12,4 2,7 Q16,4 30,7"
                      fill="none"
                      stroke={splashRim}
                      strokeWidth="1.4"
                      strokeLinecap="round"
                    />
                    <path
                      d="M22,5 Q29,-5 35,2 Q31,6 25,6 Z"
                      fill={splashFill}
                      stroke={splashRim}
                      strokeWidth="0.9"
                      transform={`scale(${(0.85 + 0.35 * spEnv * s1).toFixed(2)})`}
                    />
                    <circle
                      cx={(25 + splash.dir * s1 * 5).toFixed(1)}
                      cy={(-2 - s1 * 11 * spEnv).toFixed(1)}
                      r="2.1"
                      fill={splashFill}
                      stroke={splashRim}
                      strokeWidth="0.8"
                    />
                    <circle
                      cx={(30 + splash.dir * s2 * 6).toFixed(1)}
                      cy={(-3 - s2 * 13 * spEnv).toFixed(1)}
                      r="1.7"
                      fill={splashFill}
                      stroke={splashRim}
                      strokeWidth="0.8"
                    />
                    <circle
                      cx="20"
                      cy={(-1 - s3 * 8 * spEnv).toFixed(1)}
                      r="1.5"
                      fill={splashFill}
                      stroke={splashRim}
                      strokeWidth="0.7"
                    />
                    <circle
                      cx="-18"
                      cy={(1 - s2 * 9 * spEnv).toFixed(1)}
                      r="1.8"
                      fill={splashFill}
                      stroke={splashRim}
                      strokeWidth="0.8"
                    />
                    <circle
                      cx="-25"
                      cy={(-1 - s1 * 8 * spEnv).toFixed(1)}
                      r="1.5"
                      fill={splashFill}
                      stroke={splashRim}
                      strokeWidth="0.7"
                    />
                    <ellipse
                      cx="4"
                      cy="9"
                      rx={(18 + s1 * 14 * spEnv).toFixed(1)}
                      ry="3"
                      fill="none"
                      stroke={splashRim}
                      strokeWidth="1.1"
                      opacity={((1 - s1 * 0.5) * spEnv).toFixed(2)}
                    />
                  </>
                )}
              </g>
            )}
          </g>

          {/* Status Overlays (On hold flag, Cancelled cross, Overdue amber bubble) */}
          {status === 'hold' && (
            <g transform="translate(0,-16)">
              <line x1="12" y1="-8" x2="12" y2="-33" stroke="var(--heading)" strokeWidth="1.6" />
              <path d="M12,-33 L28,-28 L12,-23 Z" fill={danger} />
            </g>
          )}
          {status === 'cancelled' && (
            <g transform="translate(0,-16)">
              <circle cx="0" cy="-7" r="12" fill={dangerBg} stroke={danger} strokeWidth="1.6" />
              <path d="M-5.5,-12.5 L5.5,-1.5 M5.5,-12.5 L-5.5,-1.5" stroke={danger} strokeWidth="2.4" strokeLinecap="round" />
            </g>
          )}
          {status === 'overdue' && (
            <g
              transform="translate(0,-16)"
              onClick={onOverdueClick}
              style={{ cursor: onOverdueClick ? 'pointer' : 'default' }}
            >
              <rect x="-34" y="-44" width="68" height="19" rx="9.5" fill={warnFill} stroke={warnStroke} strokeWidth="1" />
              <path d="M-4,-25 L0,-19 L4,-25 Z" fill={warnFill} />
              <text
                x="0"
                y="-31"
                textAnchor="middle"
                fontFamily="Inter, sans-serif"
                fontSize="9.5"
                fontWeight="700"
                fill="#111827"
              >
                ! Overdue {overdueDays ?? 7}d
              </text>
            </g>
          )}
        </g>
      </svg>
    </div>
  )
}

/**
 * Static thin-bar + still-vessel row indicator for the bookings list (Spec H1.12).
 * Never animates or loops so lists of 50+ bookings remain calm and fast.
 */
export function LifecycleListBar({
  stepsDone,
  totalSteps,
  mode,
  status,
}: {
  stepsDone: number
  totalSteps: number
  mode: 'sea' | 'air'
  status: LifecycleVesselStatus
}) {
  const pct = totalSteps > 0 ? Math.min(100, Math.max(0, Math.round((stepsDone / totalSteps) * 100))) : 0
  const cancelled = status === 'cancelled'
  const fillColor = cancelled ? 'var(--muted)' : status === 'hold' ? '#DC2626' : 'var(--primary)'

  return (
    <div
      className="relative mt-2.5 h-1 w-full min-w-[110px] rounded-full bg-line"
      aria-label={`${stepsDone} of ${totalSteps} steps`}
    >
      <div
        className="h-full rounded-full"
        style={{ width: `${pct}%`, backgroundColor: fillColor }}
      />
      <span
        className={`pointer-events-none absolute -top-3.5 -translate-x-1/2 leading-none ${cancelled ? 'opacity-40 grayscale' : ''}`}
        style={{ left: `${pct}%` }}
        aria-hidden="true"
      >
        {mode === 'air' ? (
          <svg viewBox="-16 -10 32 20" width="20" height="13">
            <path
              fill="var(--primary)"
              d="M-14,0 L-11,-7 L-8,-7 L-6,-1.5 L8,-1.5 Q14,-1.5 16,0 Q14,1.8 8,1.8 L-9,1.8 Z"
            />
          </svg>
        ) : (
          <svg viewBox="-16 -14 32 18" width="22" height="13">
            <path fill="var(--heading)" d="M-14,-4 L11,-4 L15,-1 L12,3 L-12,3 Z" />
            <rect
              x="-11"
              y="-10"
              width="6"
              height="6"
              fill="var(--surface)"
              stroke="var(--heading)"
              strokeWidth="1"
            />
            <rect x="-3" y="-8" width="8" height="4" fill="var(--primary)" />
          </svg>
        )}
      </span>
    </div>
  )
}
