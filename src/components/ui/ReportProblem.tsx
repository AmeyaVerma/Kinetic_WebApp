import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { Bug } from 'lucide-react'
import { Modal } from './Modal'
import { Button } from './Button'
import { toast } from './Toast'
import { openReportProblem, useReport } from './reportStore'
import { supabase } from '../../lib/supabaseClient'
import { useFeature } from '../../lib/features'
import { useAuthStore, useCurrentUser } from '../../store/useAuthStore'

/* Final decisions (Settings 252): "Report a problem" on every page. It logs the page, a note and a screenshot for Ameya.
   The screenshot is taken with the browser's own screen capture (the person picks this tab), or attached as a picture.
   Reports land in public.problem_reports (SQL 1102); Admins read them under Settings, Problem reports. */


async function captureTab(): Promise<Blob | null> {
  const md = navigator.mediaDevices as MediaDevices & { getDisplayMedia?: (o?: unknown) => Promise<MediaStream> }
  if (!md?.getDisplayMedia) return null
  const stream = await md.getDisplayMedia({ video: true, preferCurrentTab: true } as unknown)
  try {
    const video = document.createElement('video')
    video.srcObject = stream
    video.muted = true
    await video.play()
    await new Promise((r) => setTimeout(r, 250))
    const cv = document.createElement('canvas')
    cv.width = video.videoWidth; cv.height = video.videoHeight
    cv.getContext('2d')?.drawImage(video, 0, 0)
    return await new Promise<Blob | null>((res) => cv.toBlob((b) => res(b), 'image/png'))
  } finally {
    stream.getTracks().forEach((t) => t.stop())
  }
}

/** The small "Report a problem" button in the bottom-right corner of every page (RKS). Faint until pointed at, hidden while it is open and when printing. */
export function ReportProblemButton() {
  const open = useReport((s) => s.open)
  if (open) return null
  return (
    <button type="button" onClick={openReportProblem} aria-label="Report a problem" title="Report a problem" data-testid="report-problem-fab"
      className="fixed bottom-4 right-4 z-[40] flex h-9 items-center gap-1.5 rounded-full border border-border bg-surface px-3 text-xs font-medium text-text-muted opacity-70 shadow-card transition-opacity hover:text-text hover:opacity-100 focus:opacity-100 max-md:bottom-24 print:hidden">
      <Bug size={14} /><span className="max-sm:hidden">Report a problem</span>
    </button>
  )
}

export function ReportProblemHost() {
  const { open, set, setReady, note: given } = useReport()
  const { pathname, search } = useLocation()
  const user = useCurrentUser()
  const tenantId = useAuthStore((s) => s.activeCompanyId)
  const [note, setNote] = useState('')
  const [shot, setShot] = useState<Blob | null>(null)
  const [preview, setPreview] = useState<string | null>(null)
  // the button inside error messages is for RKS (F195) and for any company with the switch report_problem
  const offer = useFeature('report_problem')
  useEffect(() => { setReady(offer); return () => setReady(false) }, [setReady, offer])
  useEffect(() => { if (given) setNote(given) }, [given])
  // the box closes for a moment while a picture is taken, so what is typed is kept until it is sent or cancelled
  const close = () => { useReport.setState({ open: false, note: '' }); setNote(''); setShot(null); setPreview(null) }
  useEffect(() => { if (!shot) { setPreview(null); return } const u = URL.createObjectURL(shot); setPreview(u); return () => URL.revokeObjectURL(u) }, [shot])
  if (!user || !tenantId) return null
  const page = pathname + search

  const take = async () => {
    set(false) // hide this box so the picture shows the page
    await new Promise((r) => setTimeout(r, 200))
    try { const b = await captureTab(); if (b) setShot(b); else toast('This browser cannot take a screenshot here. Attach a picture instead.') }
    catch { toast('Screenshot cancelled.') }
    set(true)
  }

  const send = async () => {
    if (!note.trim() && !shot) { toast('Write what went wrong, or add a screenshot.'); return }
    let path: string | null = null
    if (shot) {
      path = `${tenantId}/${user.id}/${Date.now()}.png`
      const { error } = await supabase.storage.from('problem-reports').upload(path, shot, { contentType: shot.type || 'image/png' })
      if (error) path = null
    }
    // The id is made here: only Admins may read reports back, so the insert cannot return it to staff.
    const id = crypto.randomUUID()
    const { error } = await supabase.from('problem_reports').insert({
      id, tenant_id: tenantId, user_id: user.id, page, note: note.trim(), screenshot_path: path,
      browser: navigator.userAgent.slice(0, 300),
    })
    if (error) { toast('Could not send the report: ' + error.message); return }
    // 18 Dec: the report is also mailed to Ameya (cc Siddharth) by report-mail. Until a mail sender is connected it mails
    // nothing; the report is saved either way, so a mail failure never shows as a failed report.
    void supabase.functions.invoke('report-mail', { body: { report_id: id } }).catch(() => undefined)
    toast(path || !shot ? 'Thanks. Your report reached Ameya.' : 'Report sent, but the screenshot could not be saved.')
    close()
  }

  return (
    <Modal open={open} onClose={close} title="Report a problem" subtitle={`Page: ${page}`}
      footer={<div className="flex justify-end gap-2"><Button variant="secondary" onClick={close}>Cancel</Button><Button onClick={send} data-testid="report-send">Send report</Button></div>}>
      <div className="space-y-3 text-fs-body">
        <label className="block">
          <span className="mb-1 block text-fs-caption font-semibold text-text-muted">What went wrong?</span>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={4} className="w-full rounded-input border border-border bg-surface px-3 py-2" placeholder="What you clicked, what you expected and what happened" />
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" onClick={take}>Take screenshot</Button>
          <label className="cursor-pointer rounded-btn border border-border px-3 py-1.5 text-xs hover:bg-surface-head">
            Attach picture
            <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => setShot(e.target.files?.[0] ?? null)} />
          </label>
          {shot && <button type="button" className="text-xs text-text-muted underline" onClick={() => setShot(null)}>Remove screenshot</button>}
        </div>
        {preview && <img src={preview} alt="Screenshot" className="max-h-48 rounded-card border border-border" />}
      </div>
    </Modal>
  )
}
