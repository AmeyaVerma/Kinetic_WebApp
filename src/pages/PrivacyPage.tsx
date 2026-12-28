import { useEffect } from 'react'
import { loginBrand } from '../lib/loginBrand'
import { PRIVACY_PATH, type PrivacyKind } from '../lib/privacyPage'
import { FEDREX_PRIVACY } from '../content/privacy/fedrex'
import { KINETIC_PRIVACY } from '../content/privacy/kinetic'
import { RKS_PRIVACY } from '../content/privacy/rks'

const TEXTS = { rks: RKS_PRIVACY, kinetic: KINETIC_PRIVACY, fedrex: FEDREX_PRIVACY }
const fill = (v: string) => v || <em className="text-text-muted">to be filled</em>

/** A11: the short privacy page, open without a sign-in. The words are in src/content/privacy, one file per company. */
export default function PrivacyPage({ kinds }: { kinds: PrivacyKind[] }) {
  const kind = kinds.length === 1 ? kinds[0] : null
  const name = kind ? loginBrand(kind).name : ''
  useEffect(() => { document.title = kind ? `Privacy · ${name}` : 'Privacy' }, [kind, name])
  const t = kind && TEXTS[kind]
  return (
    <div className="min-h-screen text-text">
      <main className="mx-auto w-full max-w-[720px] px-5 py-8 sm:py-12">
        {!t ? (
          <>
            <h1 className="text-[26px] font-bold leading-tight">Privacy</h1>
            <p className="mt-2 text-sm text-text-2">Choose the company you work with.</p>
            <ul className="mt-5 space-y-3">
              {kinds.map((k) => <li key={k}><a className="flex min-h-11 items-center rounded-card border border-border bg-surface px-4 py-3 text-sm font-semibold text-link hover:underline" href={`${PRIVACY_PATH}?company=${k}`}>{loginBrand(k).name}</a></li>)}
            </ul>
          </>
        ) : (
          <>
            <p className="text-sm font-semibold text-text-2">{name}</p>
            <h1 className="mt-1 text-[26px] font-bold leading-tight">Privacy</h1>
            {t.draft && <p className="mt-3 rounded-card border border-border bg-surface px-4 py-2.5 text-sm font-semibold" role="note">Draft. These words are not approved yet.</p>}
            <p className="mt-4 text-sm leading-relaxed text-text-2">{t.intro}</p>
            {t.sections.map((s) => (
              <section key={s.title} className="mt-6">
                <h2 className="text-[17px] font-semibold">{s.title}</h2>
                <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-text-2">{s.points.map((p) => <li key={p}>{p}</li>)}</ul>
              </section>
            ))}
            <section className="mt-6">
              <h2 className="text-[17px] font-semibold">Who to ask</h2>
              <dl className="mt-2 grid grid-cols-[96px_1fr] gap-x-3 gap-y-1.5 text-sm text-text-2">
                <dt>Name</dt><dd>{fill(t.contact.name)}</dd>
                <dt>Email</dt><dd className="break-words">{fill(t.contact.email)}</dd>
                <dt>Phone</dt><dd>{fill(t.contact.phone)}</dd>
                <dt>Address</dt><dd>{fill(t.contact.address)}</dd>
              </dl>
            </section>
            <p className="mt-6 text-sm text-text-2">Date of this text: {fill(t.date)}</p>
          </>
        )}
        <p className="mt-8 text-sm"><a href="/" className={kind === 'fedrex' ? 'font-semibold text-text underline' : 'font-semibold text-link hover:underline'}>Back to sign in</a></p>
      </main>
    </div>
  )
}
