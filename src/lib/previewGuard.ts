/**
 * A15: "Preview as user" is view-only. While it is on, anything that would save or change data is refused before it leaves the browser:
 * table writes (POST, PATCH, PUT, DELETE on /rest/v1/<table>), file uploads and deletes, and database functions whose name says they change something.
 * Reading, signing-in token refresh and the preview's own permission lookup are untouched. The server still answers as the Admin, so this is the guard.
 */
let on = false
export const setPreviewGuard = (v: boolean) => { on = v }

const WRITE_RPC = /^(set_|save_|add_|create_|update_|delete_|decide_|approve_|reject_|request_|queue_|mark_|upsert_|insert_|reset_|admin_|copy_|merge_|issue_|send_|tick_|untick_|close_|reopen_|reclose_|apply_|import_|upload_|remove_|cancel_|void_|hold_|unhold_|enqueue_|nvocc_roll|rks_queue|rks_today_mark|mfa_use|mfa_make|invite_|revoke_|grant_|submit_|finalise_|finalize_|settle_|assign_|archive_|restore_|link_|unlink_|match_|bump_)/i

export function previewBlocks(url: string, method: string): boolean {
  if (!on) return false
  const m = method.toUpperCase()
  if (url.includes('/auth/v1/')) return false
  const rpc = url.match(/\/rest\/v1\/rpc\/([a-z0-9_]+)/i)
  if (rpc) return WRITE_RPC.test(rpc[1])
  if (url.includes('/rest/v1/')) return m !== 'GET' && m !== 'HEAD'
  if (url.includes('/storage/v1/')) return m !== 'GET' && m !== 'HEAD'
  if (url.includes('/functions/v1/')) return true
  return false
}

export const PREVIEW_MESSAGE = 'Preview is view only. Nothing can be saved while you preview as another person. Exit the preview to make changes.'
