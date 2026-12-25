import { useRef, type ReactNode } from 'react'
import { Button } from './Button'

/**
 * A button that opens the file picker. (23 Dec: a Button inside a <label> looked right but did nothing, because a press on the label goes to the
 * first control in it, the button, never to the hidden file input.)
 */
export function UploadButton({ children, busy = false, onFile, testId, variant, accept = '.pdf,.jpg,.jpeg,.png' }: {
  children: ReactNode; busy?: boolean; onFile: (f: File) => void; testId?: string; variant?: 'primary' | 'secondary'; accept?: string
}) {
  const pick = useRef<HTMLInputElement>(null)
  return (
    <>
      <Button size="sm" variant={variant} disabled={busy} className="disabled:opacity-50" onClick={() => pick.current?.click()}>{busy ? 'Uploading…' : children}</Button>
      <input ref={pick} type="file" accept={accept} className="hidden" disabled={busy} data-testid={testId} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f) }} />
    </>
  )
}
