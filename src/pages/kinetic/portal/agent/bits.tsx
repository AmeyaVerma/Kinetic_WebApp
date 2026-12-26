import { useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { Download } from 'lucide-react'
import { fetchDownloadUrl, startDownload } from '../../../../lib/portalDownload'
import { notePortal } from '../../../../components/portalShell/portalApi'
import { BTN, LABEL, StatusChip } from '../../../../components/portalShell/PortalShell'
import { say } from './agentApi'
import { freeText, releaseSign, type Release } from './agentWords'

/** Small parts the agent pages share. */
export function BoxCount({ n, text }: { n: number; text: string | null }) {
  return <>{text || (n ? String(n) : '-')}</>
}
export function ReleaseChip({ release }: { release: Release }) {
  const s = releaseSign(release)
  return s ? <StatusChip status={s} /> : null
}
export function FreeDays({ left }: { left: number | null }) {
  const f = freeText(left)
  if (!f) return null
  return <span className={`text-[13px] font-medium ${f.tone === 'bad' ? 'text-danger' : f.tone === 'warn' ? 'text-warning' : 'text-success'}`}>{f.text}</span>
}

/** Opens a TDR, BL copy or SOA through the portal-download function, which checks once more that it is this agent's. */
export function DocButton({ id, name, label = 'Download', onError }: { id: string; name: string; label?: string; onError: (m: string) => void }) {
  const [busy, setBusy] = useState(false)
  const get = async () => {
    setBusy(true); onError('')
    try { startDownload(await fetchDownloadUrl({ kind: 'agent_doc', id })); notePortal('Downloaded', name) } catch (e) { onError(say(e, 'Could not download.')) }
    setBusy(false)
  }
  return <button type="button" disabled={busy} onClick={() => void get()} className={`${BTN} whitespace-nowrap`} aria-label={`${label}: ${name}`}><Download size={13} aria-hidden /> {label}</button>
}

export function Field({ label, need, hint, children }: { label: string; need?: boolean; hint?: string; children: ReactNode }) {
  return <label className={LABEL}>{label}{need && ' *'}{children}{hint && <span className="mt-1 block text-fs-caption font-normal text-text-muted">{hint}</span>}</label>
}
export function Say({ err, ok }: { err?: string; ok?: string }) {
  if (err) return <p className="text-[13px] text-danger" role="alert">{err}</p>
  return ok ? <p className="text-[13px] text-success" role="status">{ok}</p> : null
}

/** File box. With `many` the picked files are listed and can be taken off one by one. */
export function FileBox({ label, need, hint, accept, many, files, onChange, check }: {
  label: string; need?: boolean; hint?: string; accept: string; many?: boolean; files: File[]; onChange: (f: File[]) => void; check: (f: File) => string | null
}) {
  const [bad, setBad] = useState('')
  const box = useRef<HTMLInputElement>(null)
  const pick = (list: FileList | null) => {
    const got = Array.from(list ?? [])
    if (!got.length) return
    const problem = got.map(check).find(Boolean) ?? (many && files.length + got.length > 10 ? 'Attach up to 10 photos.' : '')
    setBad(problem || '')
    if (!problem) onChange(many ? [...files, ...got] : got.slice(0, 1))
  }
  return (
    <div>
      <p className={LABEL}>{label}{need && ' *'}</p>
      <button type="button" className={`${BTN} mt-1`} onClick={() => box.current?.click()} aria-label={`${label}: choose ${many ? 'files' : 'a file'}`}>{many ? (files.length ? 'Add more' : 'Choose files') : files.length ? 'Change file' : 'Choose file'}</button>
      <input ref={box} type="file" hidden accept={accept} multiple={many} onChange={(e) => { pick(e.target.files); e.target.value = '' }} />
      {hint && <p className="mt-1 text-fs-caption text-text-muted">{hint}</p>}
      {files.length > 0 && (
        <ul className="mt-1.5 space-y-1">
          {files.map((f, i) => (
            <li key={`${f.name}${i}`} className="flex items-center gap-2 text-[13px]"><span className="min-w-0 truncate">{f.name}</span>
              <button type="button" className="shrink-0 font-medium text-link hover:underline" onClick={() => onChange(files.filter((_, x) => x !== i))} aria-label={`Remove ${f.name}`}>Remove</button></li>
          ))}
        </ul>
      )}
      {bad && <p className="mt-1 text-[13px] text-danger" role="alert">{bad}</p>}
    </div>
  )
}

export function RefLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="font-mono font-semibold" onClick={(e) => e.stopPropagation()}>{children}</Link>
}
