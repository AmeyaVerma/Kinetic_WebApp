import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Ban, CheckCircle2, Flag } from 'lucide-react'
import { fmtDate } from '../../lib/dates'
import { useUiStore } from '../../store/useUiStore'
import { useCompanyKind } from '../../lib/company'
import { stepCountText } from '../../lib/lifecycleProgress'
import { lateText } from '../../lib/stepProgress'
import type { LifecycleVesselStatus } from '../../lib/lifecycleVessel'
import { holdLine } from '../../lib/holdReasons'

export interface LifecycleVesselLineProps {
  stepsDone: number
  totalSteps: number
  /** F3: optional steps, shown as (+N optional) */
  optionalSteps?: number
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
  /** RKS booking page (Siddharth 60): the late label names the step that is late. Other screens keep "Overdue". */
  nameLateStep?: boolean
  /** Sweep item 14 (Kinetic freight page): the page header already says the next action, so the ship does not repeat it. */
  hideNextAction?: boolean
  /** Compact header variant: a slightly lower line. */
  compact?: boolean
  reducedMotion?: boolean
  celebrationsEnabled?: boolean
  /** Fedrex job order (Siddharth, 20 Dec: "rather than a ship in this animation, add a container"): a box in the logo colours rides the line instead of the ship. RKS and Kinetic keep the ship.
   *  'truck' (Ameya, 21 Dec: "add the container animation on a truck on a road"): the box rides a truck on a road, the driven part in the logo colours. */
  vehicle?: 'ship' | 'container' | 'truck'
  /** RKS booking page (PhaseVoyage): the ship moves by phase, but the words and the % give the booking's real step count. */
  countText?: string
  pctOverride?: number
  /** RKS booking page top (25 Dec): only the water, the ports and the ship; the 8 phases under it say the rest. */
  bare?: boolean
  /** With `bare`: the first time it shows, the ship sails in from the origin port (about 1.1 s) instead of standing at its place. */
  sailIn?: boolean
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

const END = 16 // px kept clear at each end of the track for the two ports

/**
 * The lifecycle ship (Spec H1 and H3), a slim line: port, sea track, port, with the ship placed by stepsDone / totalSteps.
 * Opening a screen places the ship at once. When stepsDone changes after a save it sails (1.2 s forward, 1.6 s back) with a splash;
 * the animation is never cancelled or snapped by a re-render (status, hold or data refreshes), only replaced by the next change.
 * Reduce animations makes every move instant. The last step raises the harbour flag, and confetti once when Celebrations is on.
 */
export function LifecycleVesselLine({
  stepsDone,
  totalSteps,
  optionalSteps = 0,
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
  nameLateStep = false,
  hideNextAction = false,
  compact = false,
  reducedMotion,
  celebrationsEnabled,
  vehicle = 'ship',
  countText,
  pctOverride,
  bare = false,
  sailIn = false,
}: LifecycleVesselLineProps) {
  const storeReduce = useUiStore((s) => s.reduceMotion)
  const storeCelebrate = useUiStore((s) => s.celebrationsEnabled)
  const theme = useUiStore((s) => s.theme)
  const sysReduce = usePrefersReducedMotion()

  const effectiveReduce = (reducedMotion ?? storeReduce) || sysReduce
  const effectiveCelebrate = celebrationsEnabled ?? storeCelebrate
  const dark = theme === 'dark'
  // RKS glass design (Ameya, 20 Dec: "make sure the colours match each ui mode too for this, love this boat"): the same boat, cranes and waves,
  // in the glass colours: navy hull and RKS blue containers in light, a pale hull and bright blue in dark, keel red at 76%, the sailed sea blue to red.
  const glass = useCompanyKind() === 'rks'

  const targetOf = (done: number, total: number) => (total > 0 ? Math.min(1, Math.max(0, done / total)) : 0)
  const target = targetOf(stepsDone, totalSteps)
  const [enters] = useState(() => sailIn && !effectiveReduce && target > 0 && status !== 'cancelled' && status !== 'hold')
  const [pos, setPos] = useState(enters ? 0 : target)
  const [splash, setSplash] = useState<{ env: number; phase: number; dir: 1 | -1 }>({ env: 0, phase: 0, dir: 1 })
  const [tabHidden, setTabHidden] = useState(() => typeof document !== 'undefined' && document.hidden)

  const posRef = useRef(enters ? 0 : target)
  const prevDoneRef = useRef(enters ? 0 : stepsDone)
  const enteredRef = useRef(!enters)
  const celebratedRef = useRef(totalSteps > 0 && stepsDone >= totalSteps)
  const stageRef = useRef<HTMLDivElement>(null)
  const flagRef = useRef<HTMLSpanElement>(null)
  const rafRef = useRef<number | null>(null)
  // the latest switches, read by the animation without restarting it
  const live = useRef({ reduce: effectiveReduce, celebrate: effectiveCelebrate, status })
  useEffect(() => { live.current = { reduce: effectiveReduce, celebrate: effectiveCelebrate, status } })

  useEffect(() => {
    const onVis = () => setTabHidden(document.hidden)
    document.addEventListener('visibilitychange', onVis)
    return () => document.removeEventListener('visibilitychange', onVis)
  }, [])
  useEffect(() => () => { if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null } }, [])

  const fireConfetti = () => {
    const l = live.current
    if (l.reduce || !l.celebrate || l.status === 'cancelled') return
    const host = stageRef.current
    const flag = flagRef.current
    if (!host || !flag) return
    const hr = host.getBoundingClientRect()
    const fr = flag.getBoundingClientRect()
    const x0 = fr.left - hr.left + 2
    const y0 = fr.top - hr.top + 8
    const colors = ['#047857', '#34D399', '#0284C7', '#F59E0B']
    for (let i = 0; i < (bare ? 9 : 16); i++) { // calmer on the RKS booking page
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

  // Sail when the count changes. Depends only on the count, so a status or data refresh in the middle of a sail cannot snap it.
  useEffect(() => {
    const tgt = targetOf(stepsDone, totalSteps)
    const prev = prevDoneRef.current
    if (prev === stepsDone) {
      if (rafRef.current === null) { posRef.current = tgt; setPos(tgt) } // only the total changed and nothing is moving
      return
    }
    prevDoneRef.current = stepsDone
    const delta = stepsDone - prev
    const dir: 1 | -1 = delta >= 0 ? 1 : -1
    if (stepsDone < totalSteps) celebratedRef.current = false
    const done = () => {
      if (totalSteps > 0 && stepsDone >= totalSteps && !celebratedRef.current) {
        celebratedRef.current = true
        fireConfetti()
      }
    }
    if (rafRef.current !== null) { cancelAnimationFrame(rafRef.current); rafRef.current = null }
    const dur = live.current.reduce || live.current.status === 'cancelled' ? 0 : !enteredRef.current ? 1100 : delta > 0 ? 1200 : 1600
    const waits = !enteredRef.current // a booking opened by its link: the ship sails once the company's loading screen is gone (never longer than 4 s)
    enteredRef.current = true
    if (dur === 0 || Math.abs(tgt - posRef.current) < 0.0001) {
      posRef.current = tgt
      setPos(tgt)
      setSplash({ env: 0, phase: 0, dir })
      done()
      return
    }
    const from = posRef.current
    let t0: number | null = null
    const asked = performance.now()
    const step = (ts: number) => {
      if (waits && t0 === null && performance.now() - asked < 4000 && document.querySelector('.sd-veil')) { rafRef.current = requestAnimationFrame(step); return }
      if (t0 === null) t0 = ts
      const t = Math.min(1, (ts - t0) / dur)
      const cur = from + (tgt - from) * (1 - Math.pow(1 - t, 3))
      posRef.current = cur
      setPos(cur)
      setSplash({ env: Math.sin(Math.PI * t), phase: ts * 0.015, dir })
      if (t < 1) rafRef.current = requestAnimationFrame(step)
      else { rafRef.current = null; setSplash({ env: 0, phase: 0, dir }); done() }
    }
    rafRef.current = requestAnimationFrame(step)
  }, [stepsDone, totalSteps]) // eslint-disable-line react-hooks/exhaustive-deps

  const pct = totalSteps > 0 ? Math.round((stepsDone / totalSteps) * 100) : 0
  const complete = totalSteps > 0 && stepsDone >= totalSteps && status !== 'cancelled'
  const dashPaused = effectiveReduce || tabHidden || status === 'hold' || status === 'cancelled' || complete

  const G = glass
    ? dark
      ? { hullMain: '#E2E8F0', hullSide: '#94A3B8', hullKeel: '#C22D24', funnel: '#F08A4B', seaTop: 'rgba(255,255,255,0.10)', seaSide: '#7BA8FF', crane: '#A3B1C6',
          box: '#3B6FE0', boxSide: '#2A56BD', boxTop: '#F2B544', fill: 'linear-gradient(90deg, #3B6FE0, #C22D24)', wave: 'rgba(203,213,225,0.75)', splashFill: '#E0EAFF', splashRim: '#7BA8FF', window: 'rgba(255,255,255,0.10)' }
      : { hullMain: '#0F172A', hullSide: '#334155', hullKeel: '#A71717', funnel: '#D9622B', seaTop: '#DCE6F5', seaSide: '#083FB4', crane: '#64748B',
          box: '#083FB4', boxSide: '#062F87', boxTop: '#E9A23B', fill: 'linear-gradient(90deg, #083FB4, #A71717)', wave: '#64748B', splashFill: '#FFFFFF', splashRim: '#083FB4', window: '#FFFFFF' }
    : null
  const hullMain = G?.hullMain ?? (dark ? '#F1F5F9' : '#0F172A')
  const hullSide = G?.hullSide ?? (dark ? '#94A3B8' : '#334155')
  const hullKeel = G?.hullKeel ?? (dark ? '#F87171' : '#B91C1C')
  const funnel = G?.funnel ?? (dark ? '#FB923C' : '#EA580C')
  const seaTop = mode === 'air' ? (dark ? '#243247' : '#CBD5E1') : G?.seaTop ?? (dark ? 'rgba(45,212,191,0.20)' : '#CCFBF1')
  const seaSide = mode === 'air' ? (dark ? '#334155' : '#94A3B8') : G?.seaSide ?? (dark ? '#2DD4BF' : '#0D9488')
  const craneStroke = G?.crane ?? (dark ? '#7E91A8' : '#64748B')
  const waveColor = G?.wave ?? craneStroke
  const boxMain = G?.box ?? 'var(--primary)'
  const boxSide = G?.boxSide ?? 'var(--primary-hover)'
  const danger = dark ? '#F87171' : 'var(--er)'
  const dangerBg = dark ? 'rgba(239,68,68,0.20)' : '#FEE2E2'
  const warnFill = dark ? '#FBBF24' : '#F59E0B'
  const warnStroke = dark ? '#FCD34D' : '#B45309'
  const boxTop = G?.boxTop ?? warnFill
  const splashFill = G?.splashFill ?? (dark ? '#CCFBF1' : '#FFFFFF')
  const splashRim = G?.splashRim ?? (dark ? '#5EEAD4' : '#0D9488')
  const bridgeFill = G?.window ?? 'var(--surface)'
  const boxCoral = 'var(--fx-coral, var(--primary))'
  const boxAmber = 'var(--fx-amber, #F59E0B)'
  const truck = vehicle === 'truck' && mode !== 'air'

  const spEnv = status === 'cancelled' || effectiveReduce ? 0 : splash.env
  const s1 = Math.abs(Math.sin(splash.phase))
  const s2 = Math.abs(Math.cos(splash.phase * 1.3))

  const shipTitle =
    status === 'hold'
      ? (holdReason ? holdLine(holdReason) : 'On hold')
      : status === 'cancelled'
        ? `Cancelled${cancelledReason ? `: ${cancelledReason}` : ''}`
        : currentStepName
          ? `${currentStepName}${lastDate ? ` · ${fmtDate(lastDate)}` : ''}`
          : 'Not started'

  const h = compact ? 56 : 64
  // x of the ship along the track: pixels from the left, kept inside the two ports
  const shipLeft = `calc(${END}px + (100% - ${END * 2}px) * ${pos.toFixed(4)})`
  const bubbleLeft = `clamp(48px, ${shipLeft}, calc(100% - 48px))`

  return (
    <div ref={stageRef} className="relative select-none">
      {!bare && <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1" role="status" aria-live="polite">
        <div className="min-w-0">
          <p className="text-xs font-medium text-heading sm:text-[13px]">
            {stepsDone === 0 ? (
              <>
                <b>{countText ?? stepCountText(0, totalSteps, optionalSteps)}:</b> Not started
              </>
            ) : (
              <>
                <b>{countText ?? stepCountText(stepsDone, totalSteps, optionalSteps)}:</b> {currentStepName ?? 'Updated'}
                {lastDate ? <span className="ml-1.5 font-mono text-[11px] text-muted">({fmtDate(lastDate)})</span> : null}
              </>
            )}
          </p>
          <p
            className={`mt-0.5 flex flex-wrap items-center gap-1.5 text-xs ${
              status === 'hold' || status === 'cancelled'
                ? 'font-semibold text-accent-coral'
                : status === 'overdue'
                  ? 'font-semibold text-wa dark:text-[#FCD34D]'
                  : complete
                    ? 'font-semibold text-primary'
                    : 'text-muted'
            }`}
          >
            {status === 'hold' && (
              <>
                <Flag size={12} aria-hidden="true" />
                <span>{holdReason ? holdLine(holdReason) : 'On hold'}</span>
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
                    {nameLateStep ? lateText(nextStepName, overdueDays ?? 7) : `Overdue ${overdueDays ?? 7}d · Next: ${nextStepName ?? 'Update lifecycle'}`}
                  </button>
                ) : (
                  <span>{nameLateStep ? lateText(nextStepName, overdueDays ?? 7) : `Overdue ${overdueDays ?? 7}d · Next: ${nextStepName ?? 'Update lifecycle'}`}</span>
                )}
              </>
            )}
            {status === 'normal' && complete && (
              <>
                <CheckCircle2 size={12} aria-hidden="true" />
                <span>Completed · All lifecycle steps done</span>
              </>
            )}
            {status === 'normal' && !complete && nextStepName && !hideNextAction && <span>Next action: {nextStepName}</span>}
          </p>
        </div>
        <span className="rounded-btn border border-line bg-surface-2 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-heading">{pctOverride ?? pct}%</span>
      </div>}

      {!bare && (originLabel || destinationLabel) && (
        <div className="mt-1.5 flex items-center justify-between gap-3 font-mono text-[11px] font-semibold uppercase tracking-wide text-muted">
          <span className="min-w-0 max-w-[48%] truncate">{originLabel || 'Origin'}</span>
          <span className="min-w-0 max-w-[48%] truncate text-right">{destinationLabel || 'Destination'}</span>
        </div>
      )}

      {/* The slim line: ports at each end, the sea track, the ship. Sized in pixels, so it never grows with the screen. */}
      <div className="relative mt-1 w-full" style={{ height: h }} aria-hidden="true">
        {/* ports */}
        <svg className="absolute bottom-[6px] left-0" width="18" height="34" viewBox="0 0 18 34">
          <g stroke={craneStroke} strokeWidth="1.4" fill="none">
            {mode === 'air' ? <path d="M3,32 H15 M9,32 V10 M4,10 H14" /> : <><path d="M2,32 L5,6 L11,6 L14,32" /><line x1="1" y1="12" x2="17" y2="12" /></>}
          </g>
        </svg>
        <span ref={flagRef} className="absolute bottom-[6px] right-0 block h-[34px] w-[18px]">
          <svg className={bare ? 'overflow-visible' : undefined} width="18" height="34" viewBox="0 0 18 34">
            <g stroke={craneStroke} strokeWidth="1.4" fill="none">
              {mode === 'air' ? <path d="M3,32 H15 M9,32 V18" /> : <><path d="M4,32 L7,10 L13,10 L16,32" /><line x1="2" y1="16" x2="17" y2="16" /></>}
            </g>
            {/* on the RKS booking page the flag goes up once the ship is in; it rises only for the person who has just closed the booking */}
            {complete && (!bare || pos > 0.999) && (
              <g className={bare && effectiveCelebrate ? 'bkt-flag' : undefined}>
                <line x1="9" y1="10" x2="9" y2={bare ? -13 : -2} stroke="var(--heading)" strokeWidth="1.6" />
                <path d={bare ? 'M9,-13 L20,-9 L9,-5 Z' : 'M9,-2 L17,1 L9,4 Z'} fill="var(--primary)" />
              </g>
            )}
          </svg>
        </span>

        {truck ? (<>
          {/* the road: asphalt with a dashed centre line; the part already driven in the Fedrex logo colours */}
          <div className="absolute bottom-[6px] overflow-hidden rounded-full" style={{ left: END, right: END, height: 10, background: dark ? '#2A201E' : '#4A3F3C' }}>
            {stepsDone > 0 && (
              <div className="h-full" style={{ width: `${(pos * 100).toFixed(2)}%`, background: status === 'cancelled' ? craneStroke : 'linear-gradient(90deg, var(--fx-coral, #C4372F), var(--fx-amber, #C98512))', opacity: status === 'cancelled' ? 0.35 : 0.9 }} />
            )}
          </div>
          <div className={`fx-road-dash absolute ${dashPaused ? 'paused' : ''}`} style={{ left: END + 4, right: END + 4, bottom: 10.5, height: 1.5 }} />
        </>) : (<>
        {/* sea track with the sailed part filled */}
        <div className={`absolute bottom-[8px] rounded-full ${bare ? 'overflow-hidden' : ''}`} style={{ left: END, right: END, height: 8, background: seaTop, boxShadow: `0 3px 0 ${seaSide}55` }}>
          {stepsDone > 0 && (
            <div className={bare ? 'h-full origin-left' : 'h-full rounded-full'} style={{ ...(bare ? { transform: `scaleX(${pos.toFixed(4)})` } : { width: `${(pos * 100).toFixed(2)}%` }), background: status === 'cancelled' ? craneStroke : G && mode !== 'air' ? G.fill : 'var(--primary)', opacity: status === 'cancelled' ? 0.35 : G ? 0.95 : 0.85 }} />
          )}
        </div>
        {/* 7 Dec (Phase 34): rolling waves on the sea track instead of the dashed line */}
        <div className={`sd-waves absolute bottom-[8px] ${dashPaused ? 'paused' : ''}`} style={{ left: END, right: END, height: 8, background: waveColor, opacity: 0.9 }} />
        </>)}

        {/* the ship (a fixed small size; only its position moves) */}
        <div className="absolute bottom-[10px]" style={bare ? { left: END, right: END, containerType: 'inline-size' } : { left: shipLeft, width: 0 }}>
          <div className={bare ? 'absolute bottom-0 left-0 w-0' : 'contents'} style={bare ? { transform: `translateX(${(pos * 100).toFixed(2)}cqw)` } : undefined}>
          <svg className="absolute overflow-visible" style={{ left: -34, bottom: -4 }} width="68" height="40" viewBox="-34 -30 68 40">
            <title>{shipTitle}</title>
            <g className={status === 'cancelled' ? 'opacity-35 grayscale' : dashPaused ? '' : 'ship-bob'}>
              {mode === 'air' ? (
                <g>
                  <path fill={hullSide} d="M-21,-2 L-16,-12 L-11,-12 L-8,-3 L14,-5 Q23,-5 26,-1 Q22,2 13,2 L-15,3 Z" />
                  <path fill="var(--surface)" stroke={hullMain} strokeWidth="0.8" d="M-15,-1 L14,-4 Q22,-4 25,-1 L13,0 L-14,1 Z" />
                  <path fill="var(--primary)" d="M-3,-1 L-12,9 L-5,9 L7,-1 Z" />
                  <path fill={seaSide} d="M-1,-4 L-8,-10 L-3,-10 L6,-4 Z" />
                </g>
              ) : truck ? (
                <g>
                  {/* a container on a truck, facing the CFS: coral box with ribs and an amber roof, amber cab, three wheels on the road */}
                  <rect x="-28" y="-22" width="36" height="16" rx="1" fill={boxCoral} />
                  <rect x="-28" y="-22" width="36" height="2.2" fill={boxAmber} />
                  <g stroke="#000" strokeOpacity="0.2" strokeWidth="0.8">
                    {[-24, -20, -16, -12, -8, -4, 0, 4].map((x) => <line key={x} x1={x} y1="-19" x2={x} y2="-7.5" />)}
                  </g>
                  <rect x="-29.5" y="-6" width="52" height="2.6" rx="1" fill={dark ? '#D9CDC8' : '#2A1F1D'} />
                  <path d="M10,-3.5 V-15 Q10,-17 12,-17 H18.5 L24.5,-10 V-3.5 Z" fill={boxAmber} />
                  <path d="M13,-15 H18 L22,-10.6 H13 Z" fill="#2A0E0C" fillOpacity="0.55" />
                  {[-22, -15, 18].map((x) => (
                    <g key={x}>
                      <circle cx={x} cy="-1.2" r="3.4" fill="#1A1312" />
                      <circle cx={x} cy="-1.2" r="1.3" fill="#D9CDC8" />
                    </g>
                  ))}
                </g>
              ) : vehicle === 'container' ? (
                <g>
                  {/* a 40 ft box in the Fedrex logo colours: coral sides, a shaded door end, an amber roof, ribs and door bars */}
                  <polygon fill={boxCoral} points="-21,5 15,4 15,-13 -21,-12" />
                  <polygon fill={boxCoral} points="15,4 21,1 21,-16 15,-13" />
                  <polygon fill="#000" fillOpacity="0.24" points="15,4 21,1 21,-16 15,-13" />
                  <polygon fill={boxAmber} points="-21,-12 15,-13 21,-16 -15,-15" />
                  <g stroke="#000" strokeOpacity="0.2" strokeWidth="0.8">
                    {[-18, -15, -12, -9, -6, -3, 0, 3, 6, 9, 12].map((x) => (
                      <line key={x} x1={x} y1={4.5 - (x + 21) / 36} x2={x} y2={-11.5 - (x + 21) / 36} />
                    ))}
                  </g>
                  <g stroke="#000" strokeOpacity="0.32" strokeWidth="0.9">
                    <line x1="17" y1="2.6" x2="17" y2="-14" />
                    <line x1="19" y1="1.6" x2="19" y2="-15" />
                  </g>
                  <path d="M-21,5 L15,4 L21,1" fill="none" stroke="#000" strokeOpacity="0.38" strokeWidth="1.1" />
                  <path d="M-21,-12 L15,-13 L21,-16" fill="none" stroke="#fff" strokeOpacity="0.35" strokeWidth="0.7" />
                </g>
              ) : (
                <g>
                  <path fill={hullKeel} d="M-25,2 L18,2 L26,-2 L24,4 L16,6 L-23,6 Z" />
                  <path fill={hullMain} d="M-26,-5 L16,-6 L28,-2 L25,2 L17,3 L-24,3 Z" />
                  <polygon fill={hullSide} points="-25,-5 16,-6 24,-3 18,-1 -23,-1" />
                  <polygon fill={bridgeFill} stroke={hullMain} strokeWidth="0.9" points="-22,-5 -14,-6 -14,-16 -22,-15" />
                  <polygon fill={craneStroke} fillOpacity="0.3" stroke={hullMain} strokeWidth="0.9" points="-14,-6 -10,-3 -10,-13 -14,-16" />
                  <polygon fill={funnel} points="-18,-16 -14,-16 -14,-21 -18,-21" />
                  <polygon fill={boxMain} points="-9,-5 2,-5.5 2,-10.5 -9,-10" />
                  <polygon fill={boxSide} points="2,-5.5 6,-3 6,-8 2,-10.5" />
                  <polygon fill={boxMain} points="4,-5.5 14,-6 14,-10 4,-9.5" />
                  <polygon fill={boxSide} points="14,-6 18,-3.5 18,-7.5 14,-10" />
                  <polygon fill={boxTop} points="4,-9.5 13,-10 16.5,-7.8 7.5,-7.3" />
                </g>
              )}
            </g>
            {spEnv > 0.01 && !truck && (
              <g opacity={Math.min(1, spEnv * 1.15).toFixed(2)}>
                {mode === 'air' ? (
                  <path d="M-22,2 Q-36,2 -50,7 M-20,-2 Q-34,-3 -46,1" fill="none" stroke={seaSide} strokeWidth="1.6" strokeLinecap="round" />
                ) : (
                  <>
                    <path d="M-30,6 Q-18,2 -6,6 Q6,2 18,6 Q26,3 33,6" fill="none" stroke={splashFill} strokeWidth="2.6" strokeLinecap="round" />
                    <path d="M-28,7 Q-12,4 2,7 Q16,4 30,7" fill="none" stroke={splashRim} strokeWidth="1.4" strokeLinecap="round" />
                    <circle cx={(25 + splash.dir * s1 * 5).toFixed(1)} cy={(-2 - s1 * 9 * spEnv).toFixed(1)} r="2" fill={splashFill} stroke={splashRim} strokeWidth="0.8" />
                    <circle cx={(-22 + splash.dir * s2 * 4).toFixed(1)} cy={(1 - s2 * 8 * spEnv).toFixed(1)} r="1.8" fill={splashFill} stroke={splashRim} strokeWidth="0.8" />
                  </>
                )}
              </g>
            )}
            {status === 'hold' && (
              <g>
                <line x1="14" y1="-4" x2="14" y2="-27" stroke="var(--heading)" strokeWidth="1.6" />
                <path d="M14,-27 L28,-22 L14,-17 Z" fill={danger} />
              </g>
            )}
            {status === 'cancelled' && (
              <g>
                <circle cx="0" cy="-12" r="11" fill={dangerBg} stroke={danger} strokeWidth="1.6" />
                <path d="M-5,-17 L5,-7 M5,-17 L-5,-7" stroke={danger} strokeWidth="2.4" strokeLinecap="round" />
              </g>
            )}
          </svg></div>
        </div>

        {/* overdue bubble, kept inside the line at both ends */}
        {status === 'overdue' && (
          <button
            type="button"
            onClick={onOverdueClick}
            disabled={!onOverdueClick}
            tabIndex={-1}
            className="absolute top-0 -translate-x-1/2 whitespace-nowrap rounded-full border px-2 py-0.5 text-[11px] font-bold leading-none"
            style={{ left: bubbleLeft, background: warnFill, borderColor: warnStroke, color: '#111827', minHeight: 0, cursor: onOverdueClick ? 'pointer' : 'default' }}
          >
            {nameLateStep ? `! Late ${overdueDays ?? 7}d${nextStepName ? `: ${nextStepName.length > 26 ? `${nextStepName.slice(0, 25)}…` : nextStepName}` : ''}` : `! Overdue ${overdueDays ?? 7}d`}
          </button>
        )}
      </div>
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
  const glass = useCompanyKind() === 'rks'
  const fillColor = cancelled ? 'var(--muted)' : status === 'hold' ? 'var(--er)' : 'var(--primary)'

  return (
    <div
      className="relative mt-2.5 h-1 w-full min-w-[110px] rounded-full bg-line"
      aria-label={`${stepsDone} of ${totalSteps} steps`}
    >
      <div
        className={`h-full rounded-full ${glass && !cancelled && status !== 'hold' ? 'sd-grad-bar' : ''}`}
        style={{ width: `${pct}%`, background: glass && !cancelled && status !== 'hold' ? 'var(--glass-bar)' : fillColor }}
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
