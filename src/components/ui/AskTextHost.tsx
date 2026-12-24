import { useEffect, useState } from 'react'
import { Modal } from './Modal'
import { Button } from './Button'
import { useAsk } from './askText'

export function AskTextHost() {
  const req = useAsk((s) => s.req)
  const close = useAsk((s) => s.close)
  const [v, setV] = useState('')
  useEffect(() => { setV(req?.initial ?? '') }, [req])
  if (!req) return null
  const ok = req.allowEmpty || req.confirmOnly || v.trim() !== ''
  return (
    <Modal open onClose={() => close(null)} title={req.title}
      footer={<div className="flex justify-end gap-2"><Button variant="ghost" onClick={() => close(null)}>Cancel</Button><Button disabled={!ok} onClick={() => close(v.trim())}>{req.okLabel ?? 'OK'}</Button></div>}>
      {!req.confirmOnly && <label className="block text-xs text-muted">{req.label ?? 'Reason'}
        <textarea autoFocus rows={3} value={v} onChange={(e) => setV(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && ok) { e.preventDefault(); close(v.trim()) } }}
          className="mt-1 w-full rounded-btn border border-line bg-surface px-3 py-2 text-sm text-heading" />
      </label>}
    </Modal>
  )
}
