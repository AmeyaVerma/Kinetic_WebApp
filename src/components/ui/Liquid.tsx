/** The liquid colour inside a white card (styles/white-auth.css); lib/liquid.ts moves its parts with the pointer. Decoration only. */
export function Liquid() {
  return (
    <span className="lq" aria-hidden="true">
      <i data-reach="0.35" data-pace="0.045"><b className="lq-wash" /></i>
      <i data-reach="0.75" data-pace="0.085"><b className="lq-second" /></i>
      <i data-reach="0.95" data-pace="0.06"><b className="lq-band" /></i>
    </span>
  )
}
