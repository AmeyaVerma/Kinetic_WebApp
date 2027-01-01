// Every Save / Update / Submit press shows Saved or why it failed (Ameya, Dec 17: "when we press save anywhere, it should show as saved").
//   node tests/savefeedback/run.mjs
import assert from 'node:assert/strict'
import { SaveWatch, isSaveLabel, doneWord, isWriteRequest, isRowChange, failureText, isKeyedSave, ARM_MS, QUIET_MS, NO_ROWS_TEXT } from '../../src/lib/saveFeedbackCore.ts'

let n = 0
const check = (name, fn) => { fn(); n++; console.log(`ok  ${name}`) }

// A fake clock: timers run when time is moved forward.
function rig() {
  let t = 0, id = 0
  const timers = new Map()
  const done = [], busy = []
  const w = new SaveWatch({
    now: () => t,
    schedule: (fn, ms) => { const k = ++id; timers.set(k, { at: t + ms, fn }); return k },
    cancel: (k) => timers.delete(k),
    onBusy: (b, on) => busy.push(`${b}:${on}`),
    onDone: (b, o) => done.push({ b, ...o }),
  })
  const tick = (ms) => {
    t += ms
    for (const [k, v] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (v.at <= t && timers.has(k)) { timers.delete(k); v.fn() }
  }
  return { w, tick, done, busy }
}

check('save-like labels are picked up, others are not', () => {
  for (const l of ['Save', 'Save changes', '  Save\n draft ', 'Save to master', 'Update lifecycle', 'Submit for approval', 'Update password', 'Save and next'])
    assert.ok(isSaveLabel(l), l)
  for (const l of ['Saved filters (3)', 'Submitted', 'Saving…', 'Update now', 'Cancel', 'Delete', '', null, 'Unsaved'])
    assert.ok(!isSaveLabel(l), String(l))
})

check('the confirmation word follows the button', () => {
  assert.equal(doneWord('Save rate'), 'Saved')
  assert.equal(doneWord('Submit for approval'), 'Submitted')
  assert.equal(doneWord('Update lifecycle'), 'Updated')
})

check('only writes count, never reads, sign-in or the error log', () => {
  const R = 'https://x.supabase.co/rest/v1/parties?id=eq.1'
  assert.ok(isWriteRequest(R, 'PATCH'))
  assert.ok(isWriteRequest('https://x.supabase.co/rest/v1/rpc/save_ff_step', 'POST'))
  assert.ok(isWriteRequest('https://x.supabase.co/storage/v1/object/docs/a.pdf', 'POST'))
  assert.ok(isWriteRequest('https://x.supabase.co/functions/v1/portal-invite', 'POST'))
  assert.ok(!isWriteRequest(R, 'GET'))
  assert.ok(!isWriteRequest('https://x.supabase.co/rest/v1/rpc/voyage_moves', 'POST')) // the question which bookings take the new dates is no save
  assert.ok(isWriteRequest('https://x.supabase.co/rest/v1/rpc/change_sailing_dates', 'POST'))
  assert.ok(!isWriteRequest(R, undefined))
  assert.ok(!isWriteRequest('https://x.supabase.co/auth/v1/token', 'POST'))
  assert.ok(!isWriteRequest('https://x.supabase.co/rest/v1/client_errors', 'POST'))
  assert.ok(isRowChange(R, 'PATCH') && isRowChange(R, 'DELETE'))
  assert.ok(!isRowChange(R, 'POST') && !isRowChange('https://x.supabase.co/rest/v1/rpc/f', 'POST'))
})

check('a save that writes and succeeds shows Saved, once, after the last write', () => {
  const { w, tick, done, busy } = rig()
  w.arm('btn', 'Save')
  tick(100)
  assert.ok(w.begin()); assert.ok(w.begin())
  w.end({ ok: true })
  tick(QUIET_MS + 10)
  assert.equal(done.length, 0, 'still one write running')
  w.end({ ok: true })
  tick(QUIET_MS - 10)
  assert.equal(done.length, 0, 'waits for the quiet gap')
  tick(20)
  assert.deepEqual(done, [{ b: 'btn', kind: 'saved', word: 'Saved' }])
  assert.deepEqual(busy, ['btn:true', 'btn:false'])
  assert.ok(!w.active)
})

check('a follow-up write in the quiet gap joins the same save', () => {
  const { w, tick, done } = rig()
  w.arm('b', 'Save')
  w.begin(); w.end({ ok: true })
  tick(QUIET_MS - 100)
  w.begin(); tick(1000); w.end({ ok: false, text: 'a required field is empty.' })
  tick(QUIET_MS + 1)
  assert.deepEqual(done, [{ b: 'b', kind: 'failed', text: 'a required field is empty.' }])
})

check('a failed write shows the first reason, never Saved', () => {
  const { w, tick, done } = rig()
  w.arm('b', 'Submit')
  w.begin(); w.begin()
  w.end({ ok: false, text: 'first' }); w.end({ ok: false, text: 'second' })
  tick(QUIET_MS + 1)
  assert.deepEqual(done, [{ b: 'b', kind: 'failed', text: 'first' }])
})

check('an update that changed no row is not called saved', () => {
  const { w, tick, done } = rig()
  w.arm('b', 'Save')
  w.begin(); w.end({ ok: true, noRows: true })
  tick(QUIET_MS + 1)
  assert.deepEqual(done, [{ b: 'b', kind: 'failed', text: NO_ROWS_TEXT }])
  // But one real write next to it is a save.
  w.arm('b', 'Save'); w.begin(); w.begin(); w.end({ ok: true, noRows: true }); w.end({ ok: true })
  tick(QUIET_MS + 1)
  assert.equal(done[1].kind, 'saved')
})

check('a press that never writes (a missing field stopped it) shows nothing and lets go', () => {
  const { w, tick, done, busy } = rig()
  w.arm('b', 'Save')
  tick(ARM_MS + 1)
  assert.ok(!w.active)
  assert.ok(!w.begin(), 'a later background write is not counted')
  assert.equal(done.length, 0)
  assert.equal(busy.length, 0, 'the button never looked busy')
})

check('writes with no save press pass through', () => {
  const { w } = rig()
  assert.ok(!w.begin())
})

check('a second press while saving does not start a second message', () => {
  const { w, tick, done } = rig()
  w.arm('a', 'Save'); w.begin()
  w.arm('b', 'Save')
  w.end({ ok: true }); tick(QUIET_MS + 1)
  assert.deepEqual(done.map((d) => d.b), ['a'])
})

check('an answer that never came is not called "Not saved", and a keyed save is left to its screen (kr/073)', () => {
  const run = (...rs) => { const { w, tick, done } = rig(); w.arm('b', 'Save'); for (const r of rs) { w.begin(); w.end(r) } tick(QUIET_MS + 1); return done }
  assert.deepEqual(run({ ok: false, text: 'x', lost: true }), [{ b: 'b', kind: 'unsure' }])
  assert.deepEqual(run({ ok: false, text: 'x', lost: true }, { ok: false, text: 'refused' }), [{ b: 'b', kind: 'failed', text: 'refused' }])
  assert.deepEqual(run({ ok: false, text: 'x', lost: true, quiet: true }), [])
  assert.deepEqual(run({ ok: false, text: 'x', lost: true, quiet: true }, { ok: true }), [{ b: 'b', kind: 'saved', word: 'Saved' }])
  assert.equal(isKeyedSave('https://x/rest/v1/rpc/save_invoice_once'), true); assert.equal(isKeyedSave('https://x/rest/v1/rpc/save_invoice'), false)
})

check('failure reasons are plain words', () => {
  assert.match(failureText(403, { code: '42501', message: 'permission denied for table parties' }), /do not have access/)
  assert.match(failureText(409, { code: '23505', message: 'duplicate key value violates unique constraint "x"' }), /already exists/)
  assert.match(failureText(400, { code: '23502', message: 'null value in column "name"' }), /required field/)
  assert.match(failureText(401, {}), /sign-in has expired/)
  assert.match(failureText(503, null), /server had a problem/)
  assert.equal(failureText(400, { code: 'P0001', message: 'Needs approval from an Admin' }), 'Needs approval from an Admin.')
  assert.equal(failureText(413, { message: 'Files over 10 MB are not accepted.' }), 'Files over 10 MB are not accepted.')
  assert.ok(failureText(400, { message: 'x'.repeat(400) }).length <= 180)
})

console.log(`\n${n} checks passed`)
