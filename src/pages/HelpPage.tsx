import { useBackState } from '../lib/backState'
import { useMemo } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { BookOpen, ChevronLeft, ChevronRight, Image as ImageIcon, Search } from 'lucide-react'
import { PageHeader } from '../components/ui/PageHeader'
import { Card } from '../components/ui/Card'
import { HELP_GROUPS, helpTopic, helpTopicsFor, isWritten } from '../lib/helpTopics'
import { useCompanyKind } from '../lib/company'

/** N2: Help, the list of tutorials. */
export function HelpPage() {
  const [q, setQ] = useBackState('help-page.q', '')
  const needle = q.trim().toLowerCase()
  const kind = useCompanyKind()
  const shown = useMemo(() => helpTopicsFor(kind).filter((t) => !needle || `${t.title} ${t.summary} ${t.steps.map((s) => s.title).join(' ')}`.toLowerCase().includes(needle)), [needle, kind])
  return (
    <div className="max-w-5xl">
      <PageHeader title="Help" subtitle="Short tutorials on how to do things in the app, step by step." />
      <label className="relative mb-6 block max-w-md">
        <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-text-muted" aria-hidden />
        <input value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') setQ('') }} placeholder="Search the tutorials" aria-label="Search the tutorials"
          className="w-full rounded-input border border-border bg-surface py-2 pl-9 pr-3 text-fs-body text-text placeholder:text-text-muted focus:border-accent focus:outline-none" />
      </label>
      {shown.length === 0 && <p className="text-fs-body text-text-muted">No tutorial matches “{q.trim()}”.</p>}
      <div className="space-y-6">
        {HELP_GROUPS.map((g) => {
          const items = shown.filter((t) => t.group === g)
          if (!items.length) return null
          return (
            <section key={g}>
              <h2 className="mb-2 text-fs-caption font-semibold uppercase tracking-[0.08em] text-text-muted">{g}</h2>
              <div className="grid gap-3 sm:grid-cols-2">
                {items.map((t) => (
                  <Link key={t.slug} to={`/help/${t.slug}`} className="group block" data-testid={`help-topic-${t.slug}`}>
                    <Card className="flex h-full items-start gap-3 p-4 transition-colors group-hover:border-accent/50">
                      <BookOpen size={18} className="mt-0.5 shrink-0 text-accent" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <p className="text-fs-body font-semibold text-text">{t.title}</p>
                        <p className="mt-0.5 text-fs-table text-text-muted">{t.summary}</p>
                        <p className="mt-2 text-fs-caption text-text-muted">{t.steps.length} steps{isWritten(t) ? '' : ' · being written'}</p>
                      </div>
                      <ChevronRight size={16} className="mt-0.5 shrink-0 text-text-muted group-hover:text-accent" aria-hidden />
                    </Card>
                  </Link>
                ))}
              </div>
            </section>
          )
        })}
      </div>
    </div>
  )
}

/** N2: one tutorial. Contents on the left (desktop), numbered steps with room for a picture, previous and next at the foot. */
export function HelpTopicPage() {
  const { slug } = useParams()
  const kind = useCompanyKind()
  const t = helpTopic(slug, kind)
  if (!t) return <Navigate to="/help" replace />
  const list = helpTopicsFor(kind)
  const i = list.indexOf(t)
  const prev = list[i - 1]
  const next = list[i + 1]
  const stepId = (n: number) => `step-${n + 1}`
  return (
    <div className="max-w-5xl">
      <Link to="/help" className="mb-3 inline-flex items-center gap-1 text-fs-table font-medium text-accent hover:underline"><ChevronLeft size={14} /> Help</Link>
      <PageHeader title={t.title} subtitle={t.summary} tag={<span className="rounded-chip bg-surface-head px-2 py-0.5 text-fs-caption font-medium text-text-muted">{t.group}</span>} />
      <div className="grid gap-6 lg:grid-cols-[13rem_1fr]">
        <nav aria-label="Steps in this tutorial" className="lg:sticky lg:top-4 lg:self-start">
          <p className="mb-2 text-fs-caption font-semibold uppercase tracking-[0.08em] text-text-muted">In this tutorial</p>
          <ol className="space-y-1 text-fs-table">
            {t.steps.map((s, n) => <li key={n}><a href={`#${stepId(n)}`} className="flex gap-2 rounded-btn px-2 py-1 text-text hover:bg-surface-head"><span className="w-4 shrink-0 text-right font-mono text-text-muted">{n + 1}</span>{s.title}</a></li>)}
          </ol>
        </nav>
        <div className="space-y-4">
          {t.steps.map((s, n) => (
            <Card key={n} className="scroll-mt-4 p-5" >
              <section id={stepId(n)} aria-labelledby={`${stepId(n)}-title`}>
                <h2 id={`${stepId(n)}-title`} className="flex items-center gap-3 text-fs-section font-semibold text-text">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-fs-table font-bold text-accent">{n + 1}</span>
                  {s.title}
                </h2>
                <div className="mt-3 space-y-2 pl-10 text-fs-body text-text">
                  {s.body ? s.body.split('\n').filter(Boolean).map((p, k) => <p key={k}>{p}</p>) : <p className="text-text-muted">Being written. This step will explain it with a picture.</p>}
                  {s.image
                    ? <img src={s.image} alt={s.title} loading="lazy" className="mt-2 w-full rounded-card border border-border" />
                    : !s.body && <div className="mt-2 flex aspect-[16/7] items-center justify-center rounded-card border border-dashed border-border bg-surface-head text-text-muted" aria-hidden><ImageIcon size={22} /></div>}
                </div>
              </section>
            </Card>
          ))}
          <div className="flex flex-wrap justify-between gap-3 pt-2 text-fs-table">
            {prev ? <Link to={`/help/${prev.slug}`} className="inline-flex items-center gap-1 font-medium text-accent hover:underline"><ChevronLeft size={14} /> {prev.title}</Link> : <span />}
            {next ? <Link to={`/help/${next.slug}`} className="inline-flex items-center gap-1 font-medium text-accent hover:underline">{next.title} <ChevronRight size={14} /></Link> : <span />}
          </div>
        </div>
      </div>
    </div>
  )
}
