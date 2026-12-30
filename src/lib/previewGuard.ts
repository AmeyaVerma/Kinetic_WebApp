/**
 * A15: "Preview as user" is view-only. While it is on, anything that would save or change data is refused before it leaves the browser:
 * table writes (POST, PATCH, PUT, DELETE on /rest/v1/<table>), file uploads and deletes, our server functions, and every database function that is not
 * on the list of reading ones (previewReads.ts, kr/072). A new function is therefore blocked until somebody puts it on the list.
 * Reading, signing-in token refresh and the preview's own permission lookup are untouched. The server still answers as the Admin, so this is the guard.
 */
import { PREVIEW_READS } from './previewReads'

let on = false
export const setPreviewGuard = (v: boolean) => { on = v }
export const previewGuardOn = () => on

export function previewBlocks(url: string, method: string): boolean {
  if (!on) return false
  const m = method.toUpperCase()
  if (url.includes('/auth/v1/')) return false
  const rpc = url.match(/\/rest\/v1\/rpc\/([a-z0-9_]+)/i)
  if (rpc) return !PREVIEW_READS.has(rpc[1])
  if (url.includes('/rest/v1/')) return m !== 'GET' && m !== 'HEAD'
  if (url.includes('/storage/v1/')) return m !== 'GET' && m !== 'HEAD' && !/\/object\/(sign|list|info)\//.test(url) // asking for a link to open a file is reading
  if (url.includes('/functions/v1/')) return true
  return false
}

export const PREVIEW_MESSAGE = 'Preview is view only. Nothing can be saved while you preview as another person. Exit the preview to make changes.'
