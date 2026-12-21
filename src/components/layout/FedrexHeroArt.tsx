import { useLayoutEffect, useRef, type ReactElement } from 'react'
/** Fedrex v2 header picture (Siddharth, 21 Dec: the v2 design, Fedrex only): a quay crane lowering a box onto the container
 *  stacks, a gate with a barrier that lifts, and a truck driving through. Drawn in white and logo amber on the band, behind the
 *  page title. Decoration only: hidden from screen readers, takes no clicks, and stands still under Reduce motion. */
export function FedrexHeroArt() {
  const box = useRef<HTMLDivElement>(null)
  // The picture sits in the free space of the title row, between the title and its buttons, so it never covers text or a
  // button. Where that space is too narrow (a page with many buttons, or a small screen) it is hidden.
  useLayoutEffect(() => {
    const hero = box.current?.parentElement
    if (!hero) return
    const W = 240, GAP = 32
    const place = () => {
      const svg = box.current?.querySelector('svg') as SVGSVGElement | null
      if (!svg) return
      const head = hero.querySelector('.page-header') as HTMLElement | null
      const title = head?.firstElementChild as HTMLElement | null
      const acts = head && head.children.length > 1 ? head.lastElementChild as HTMLElement : null
      const hb = hero.getBoundingClientRect()
      if (!head || !title || window.innerWidth < 1280) { svg.style.display = 'none'; return }
      // the title block may stretch; measure its widest child instead
      const textRight = Math.max(...Array.from(title.children).map((c) => { const r = document.createRange(); r.selectNodeContents(c); return r.getBoundingClientRect().right }), title.getBoundingClientRect().left)
      const right = acts && acts.getBoundingClientRect().width > 0 ? acts.getBoundingClientRect().left : head.getBoundingClientRect().right
      const free = right - textRight
      if (free < W + GAP * 2) { svg.style.display = 'none'; return }
      const left = Math.min(right - GAP - W, textRight + (free - W) / 2 + 80)
      svg.style.display = 'block'
      svg.style.left = `${left - hb.left}px`
      svg.style.top = `${head.getBoundingClientRect().top - hb.top - 6}px`
    }
    place()
    const raf = requestAnimationFrame(place)
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place)
    ro?.observe(hero)
    const mo = new MutationObserver(() => requestAnimationFrame(place))
    mo.observe(hero, { childList: true, subtree: true, characterData: true })
    window.addEventListener('resize', place)
    return () => { cancelAnimationFrame(raf); ro?.disconnect(); mo.disconnect(); window.removeEventListener('resize', place) }
  }, [])
  const cols = ['#FFFFFF', '#FFD8A8', '#FFB4A2', '#FFE8CC']
  const stacks: ReactElement[] = []
  for (let c = 0; c < 9; c++) {
    const h = 1 + ((c * 7) % 4)
    for (let r = 0; r < h; r++) {
      stacks.push(<rect key={`${c}-${r}`} x={120 + c * 30} y={126 - r * 14} width={27} height={12} rx={1.5} fill={cols[(c + r) % 4]} opacity={0.35 + ((c + r) % 3) * 0.15} />)
    }
  }
  return (
    <div ref={box} className="fx-hero-art" aria-hidden="true" data-testid="fx-hero-art">
      <svg viewBox="0 0 460 150" preserveAspectRatio="xMaxYMax meet" focusable="false">
        <g opacity=".3" fill="#FFFFFF">{Array.from({ length: 23 }, (_, i) => <rect key={i} x={i * 20} y={139} width={12} height={2} />)}</g>
        {stacks}
        <g stroke="#FFFFFF" strokeWidth={3} fill="none" opacity=".9">
          <path d="M140,140 V20 M380,140 V20 M130,22 H392" />
          <path d="M140,40 L160,22 M380,40 L360,22" strokeWidth={2} />
        </g>
        <g className="fx-art-trolley">
          <rect x={240} y={17} width={26} height={10} rx={2} fill="#FFD166" />
          <line className="fx-art-cable" x1={253} y1={27} x2={253} y2={70} stroke="#FFFFFF" strokeWidth={1.2} />
          <rect className="fx-art-box" x={239} y={70} width={28} height={12} rx={1.5} fill="#FFD166" />
        </g>
        <g transform="translate(410,104)">
          <rect x={0} y={0} width={6} height={36} fill="#FFFFFF" opacity=".9" />
          <g className="fx-art-barrier">
            <rect x={3} y={1} width={46} height={5} rx={2} fill="#FFFFFF" />
            <rect x={13} y={1} width={8} height={5} fill="#E8452C" />
            <rect x={31} y={1} width={8} height={5} fill="#E8452C" />
          </g>
        </g>
        <g className="fx-art-truck">
          <g transform="translate(0,112)">
            <rect x={0} y={0} width={34} height={14} rx={2} fill="#FFFFFF" opacity=".85" />
            <rect x={34} y={4} width={12} height={10} rx={2} fill="#FFFFFF" />
            <circle cx={8} cy={17} r={3} fill="#FFFFFF" />
            <circle cx={40} cy={17} r={3} fill="#FFFFFF" />
          </g>
        </g>
      </svg>
    </div>
  )
}
