import { useEffect, useState } from 'react'
import type { BlSnapshot } from '../../lib/pdf/blSnapshot'
import { blPdfBlob } from '../../lib/pdf/blPdf'

/** The Kinetic BL on screen, backside included: the same file that prints. */
export function KlBlPreview({ snapshot }: { snapshot: BlSnapshot }) {
  const [url, setUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // The snapshot is rebuilt on every render of the tab; only a real change makes the PDF again.
  const key = JSON.stringify(snapshot)
  useEffect(() => {
    let live = true
    let made: string | null = null
    blPdfBlob(JSON.parse(key) as BlSnapshot).then(
      (blob) => {
        if (!live) return
        made = URL.createObjectURL(blob)
        setUrl(made)
        setError(null)
      },
      (e: unknown) => {
        if (live) setError(e instanceof Error ? e.message : 'Could not show the BL')
      },
    )
    return () => {
      live = false
      if (made) URL.revokeObjectURL(made)
    }
  }, [key])
  if (error) return <p className="rounded border border-line bg-surface-2 p-3 text-sm text-muted">{error}</p>
  return <iframe title="Bill of Lading" src={url ?? undefined} className="min-h-[70vh] w-full rounded border" />
}
