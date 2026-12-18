import { Check } from 'lucide-react'
import { Card } from '../ui/Card'
import { KL_PRESET_NAMES, KL_ROLE_MATRIX } from '../../lib/klDomain'

/** P11 K20 (Kinetic): the read-only matrix of what each preset gives. Only Admin and Staff exist; Ops, Docs, Accts, MNR and Sales are
    presets that put ticks on a person, so this table explains them. It changes nothing. */
export function KlRoleMatrix() {
  const box = (on: boolean, admin = false) => (
    <span className={`inline-flex h-5 w-5 items-center justify-center rounded-[5px] border ${on ? (admin ? 'border-text-muted bg-text-muted text-surface' : 'border-accent bg-accent text-accent-ink') : 'border-border bg-surface'}`}
      aria-label={on ? 'yes' : 'no'}>
      {on && <Check size={13} strokeWidth={3} />}
    </span>
  )
  return (
    <Card className="overflow-x-auto" data-testid="kl-role-matrix">
      <div className="border-b border-border px-5 py-4">
        <p className="text-fs-section font-semibold text-text">What each role can see</p>
        <p className="text-fs-caption text-text-2">Same matrix as RKS. Rows marked Kinetic are new. A role here is a preset: applying it to a person ticks these boxes, and each box can still be changed on its own.</p>
      </div>
      <table className="w-full text-fs-body">
        <thead className="text-fs-caption uppercase tracking-wide text-text-muted">
          <tr>
            <th className="px-5 py-2.5 text-left font-semibold">Area</th>
            <th className="px-2 py-2.5" />
            <th className="px-3 py-2.5 text-center font-semibold">Admin</th>
            {KL_PRESET_NAMES.map((p) => <th key={p} className="px-3 py-2.5 text-center font-semibold">{p}</th>)}
          </tr>
        </thead>
        <tbody>
          {KL_ROLE_MATRIX.map((r) => (
            <tr key={r.area}>
              <td className="px-5 py-2 text-text">{r.area}</td>
              <td className="px-2 py-2">{r.kinetic && <span className="rounded-btn bg-accent-tint px-2 py-0.5 text-fs-caption text-accent">Kinetic</span>}</td>
              <td className="px-3 py-2 text-center">{box(true, true)}</td>
              {KL_PRESET_NAMES.map((p) => <td key={p} className="px-3 py-2 text-center">{box(r.presets.includes(p))}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="border-t border-border px-5 py-3 text-fs-caption text-text-2">Admin rows can't be unticked. Profit, rates, SOA and agency commission stay Admin only and are never a tick. Accounts also see invoice, D&amp;D and M&amp;R amounts, never profit.</p>
    </Card>
  )
}
