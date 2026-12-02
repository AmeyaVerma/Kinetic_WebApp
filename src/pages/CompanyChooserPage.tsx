import { useEffect, useState } from 'react'
import { ArrowRight, LogOut } from 'lucide-react'
import { useAuthStore, lastCompanyId } from '../store/useAuthStore'
import { ROLE_LABELS } from '../lib/rbac'
import { companyCode, companyKindOf } from '../lib/company'
import { SCREEN_LOGO, trimMargins, useThemedLogo } from '../lib/useCompanyBrand'
import { supabase } from '../lib/supabaseClient'

/**
 * Which company am I working in? (spec A2)
 *
 * Kinetic and RKS are separate GST-registered businesses that share a login. Raising an invoice or a BL in the wrong one is a tax and legal problem,
 * so the choice is made deliberately. Each company is its real logo in a round circle with a soft blur behind it, its name, "Last used" and "Enter as <role>".
 * Someone who belongs to one company never sees this: their company is selected for them.
 */
/** A company's logo on the chooser: no disc or tile, drawn straight on the card; in dark mode it is recoloured so it stays readable. */
function ChooserLogo({ logo, code, small }: { logo: string | undefined; code: string; small?: boolean }) {
  const src = useThemedLogo(logo ?? null)
  return (
    <span className="relative flex h-24 w-full max-w-[220px] items-center justify-center overflow-hidden p-1">
      {logo ? (src ? <img src={src} alt="" className={`object-contain ${small ? 'max-h-[78%] max-w-[78%]' : 'max-h-full max-w-full'}`} /> : null) : <span className="font-display text-xl font-extrabold text-primary">{code}</span>}
    </span>
  )
}

export function CompanyChooserPage() {
  const { companies, setActiveCompany, signOut, profile } = useAuthStore()
  const [busy, setBusy] = useState<string | null>(null)
  const [logos, setLogos] = useState<Map<string, string>>(new Map())

  // the whole logo (name and tagline, as in the sidebar), else the small mark; signed for a short time, only for companies the person belongs to
  useEffect(() => {
    let live = true
    void (async () => {
      const { data } = await supabase.rpc('company_logos')
      const rows = (data as { tenant_id: string; mark_path: string | null; logo_path: string | null }[] | null) ?? []
      const out = new Map<string, string>()
      for (const r of rows) {
        if (SCREEN_LOGO.kinetic && companies.some((c) => c.id === r.tenant_id && companyKindOf(c.name) === 'kinetic')) { out.set(r.tenant_id, SCREEN_LOGO.kinetic); continue }
        const path = r.logo_path || r.mark_path
        if (!path) continue
        const { data: s } = await supabase.storage.from('company-assets').createSignedUrl(path, 3600)
        if (s?.signedUrl) out.set(r.tenant_id, await trimMargins(s.signedUrl))
      }
      if (live) setLogos(out)
    })()
    return () => { live = false }
  }, [companies.length])

  const choose = async (id: string) => {
    setBusy(id)
    await setActiveCompany(id)
    setBusy(null)
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-b from-surface-2 to-bg px-4 py-10">
      <div className="w-full max-w-2xl">
        <div className="mb-8 text-center">
          <h1 className="text-2xl font-bold text-heading">Choose a company</h1>
          <p className="mt-1.5 text-sm text-muted">{profile ? `Signed in as ${profile.name}. ` : ''}Everything you do belongs to the company you pick. You can switch from the menu at the top left.</p>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          {companies.map((c) => {
            const last = c.id === lastCompanyId()
            const logo = logos.get(c.id)
            return (
              <button
                key={c.id}
                type="button"
                disabled={busy !== null}
                onClick={() => void choose(c.id)}
                className={`group relative flex flex-col items-center overflow-hidden rounded-[22px] border bg-surface p-7 text-center shadow-card transition hover:-translate-y-0.5 hover:border-primary disabled:opacity-60 ${last ? 'border-primary ring-1 ring-primary' : 'border-line'}`}
              >
                {/* soft blur behind the circle */}
                <span aria-hidden="true" className="pointer-events-none absolute left-1/2 top-4 h-32 w-32 -translate-x-1/2 rounded-full bg-primary/15 blur-2xl" />
                <ChooserLogo logo={logo} code={companyCode(c.name)} small={companyKindOf(c.name) === 'rks'} />
                <span aria-hidden={!last} className={`relative mt-4 text-[10px] font-semibold uppercase tracking-wide text-primary ${last ? '' : 'invisible'}`}>Last used</span>
                <span className="relative mt-0.5 text-[15px] font-semibold text-heading">{c.name}</span>
                <span className="relative mt-3 flex items-center gap-1.5 text-xs font-medium text-primary">
                  {busy === c.id ? 'Opening…' : `Enter as ${ROLE_LABELS[c.role] ?? c.role}`}
                  {busy !== c.id && <ArrowRight size={13} className="transition group-hover:translate-x-0.5" />}
                </span>
              </button>
            )
          })}
        </div>

        {companies.length === 0 && (
          <div className="rounded-card border border-line bg-surface p-6 text-center">
            <p className="text-sm text-heading">You have not been given access to a company yet.</p>
            <p className="mt-1 text-xs text-muted">An Admin can grant it from Users and Roles.</p>
          </div>
        )}

        <div className="mt-8 text-center">
          <button type="button" onClick={() => void signOut()} className="inline-flex items-center gap-1.5 text-xs font-medium text-muted hover:text-heading"><LogOut size={13} /> Log out</button>
        </div>
      </div>
    </div>
  )
}
