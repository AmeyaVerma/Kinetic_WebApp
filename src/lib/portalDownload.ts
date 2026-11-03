import { supabase } from './supabaseClient'

/**
 * Asks the portal-download function for a short-lived link.
 *
 * The function re-checks the whole chain on every call (published, approved,
 * paid, released, whichever applies), so a stale screen cannot fetch a file
 * that has since been blocked. A refusal comes back as an HTTP error whose body
 * holds the reason, which is surfaced here as the thrown message.
 */
export async function fetchDownloadUrl(body: Record<string, unknown>): Promise<string> {
  const { data, error } = await supabase.functions.invoke('portal-download', { body })
  if (error) {
    let message = error.message
    try {
      const res = (error as unknown as { context?: Response }).context
      const parsed = await res?.json()
      if (parsed?.error) message = parsed.error
    } catch {
      /* keep the generic message */
    }
    throw new Error(message)
  }
  const url = (data as { url?: string } | null)?.url
  if (!url) throw new Error('Could not prepare the download.')
  return url
}

/** Opens a link in a new tab, for view-only documents. */
export function openInTab(url: string) {
  window.open(url, '_blank', 'noopener')
}

/** Starts a download without leaving the page. */
export function startDownload(url: string) {
  window.location.href = url
}
