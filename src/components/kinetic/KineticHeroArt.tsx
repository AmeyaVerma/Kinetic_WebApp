/**
 * Kinetic UI v2 (Siddharth, 22 Dec): the hero's own art, drawn behind the page title.
 * A slow light sweep and, on wide screens, a ship sailing a dotted route over moving waves.
 * Decoration only: no data, nothing to press, hidden from screen readers, gone on print and on narrow screens,
 * and still under "Reduce motion" (kinetic-v2.css). It sits in its own clipped layer so pop-ups in the hero are never cut off.
 */
const ROUTE = 'M20,92 C120,20 300,10 440,70'

function Ship() {
  return (
    <svg width="36" height="24" viewBox="0 0 36 24" x={-18} y={-20}>
      <path d="M2 15h32l-4 7H6z" fill="#fff" />
      <rect x="7" y="9" width="5" height="6" fill="#fff" opacity=".75" />
      <rect x="13" y="9" width="5" height="6" fill="#fff" opacity=".55" />
      <rect x="19" y="9" width="5" height="6" fill="#fff" opacity=".75" />
      <rect x="26" y="4" width="5" height="11" fill="#fff" />
    </svg>
  )
}

const WAVE = 'M0,132 q20,-8 40,0' + ' t40,0'.repeat(12)
const WAVE2 = 'M0,142 q20,-6 40,0' + ' t40,0'.repeat(12)

export function KineticHeroArt() {
  return (
    <div className="kl-hero-art" aria-hidden="true">
      <div className="sd-hero-grad" />{/* the shared moving hero layer (shared-v2.css), in Kinetic's own --glass-hero */}
      <div className="kl-hero-shine" />
      <svg className="kl-hero-sea" viewBox="0 0 460 150" preserveAspectRatio="xMaxYMax meet">
        <defs>
          <linearGradient id="kl-wv" x1="0" x2="1">
            <stop offset="0" stopColor="#fff" stopOpacity="0" />
            <stop offset=".5" stopColor="#fff" stopOpacity=".35" />
            <stop offset="1" stopColor="#fff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <g opacity=".3" fill="#fff">
          {Array.from({ length: 120 }, (_, i) => <circle key={i} cx={(i % 24) * 20 + 6} cy={Math.floor(i / 24) * 16 + 8} r="1" />)}
        </g>
        <path d={ROUTE} fill="none" stroke="rgba(255,255,255,.55)" strokeWidth="1.5" strokeDasharray="3 6" />
        <g fill="#fff"><circle cx="20" cy="92" r="4" /><circle cx="440" cy="70" r="4" /></g>
        <circle className="kl-ping" cx="20" cy="92" r="4" fill="none" stroke="#fff" />
        <circle className="kl-ping kl-ping-late" cx="440" cy="70" r="4" fill="none" stroke="#fff" />
        <g className="kl-sail" style={{ offsetPath: `path('${ROUTE}')` }}><g className="kl-bob"><Ship /></g></g>
        <g opacity=".5">
          <path className="kl-wave" d={WAVE} stroke="url(#kl-wv)" strokeWidth="2" fill="none" />
          <path className="kl-wave kl-wave-back" d={WAVE2} stroke="url(#kl-wv)" strokeWidth="1.5" fill="none" />
        </g>
      </svg>
    </div>
  )
}

/**
 * Kinetic UI v2 (Siddharth, 22 Dec: "for the gradients being used anywhere ... i want them to be moving as well"):
 * the dark page's teal and coral aurora on its own fixed layer, so it can drift by transform alone (no repaint). Dark mode only.
 */
export function KineticPageFlow() {
  return <div className="kl-page-flow" aria-hidden="true" />
}
