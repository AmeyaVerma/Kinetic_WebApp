// Late papers, empty and fake files, odd figures and a paper that is another paper (SQL 4027). node tests/documents/papers.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
const load = async (f, map = {}) => { let js = ts.transpileModule(readFileSync(new URL(`../../src/lib/${f}`, import.meta.url), 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText; for (const [a, b] of Object.entries(map)) js = js.replaceAll(`'${a}'`, `'${b}'`); return `data:text/javascript;base64,${Buffer.from(js).toString('base64')}` }
const stub = (js) => `data:text/javascript;base64,${Buffer.from(js).toString('base64')}`

// 1. who may add what on a step, and on a closed booking
const { mayUploadOnStep, LATE_PAPERS } = await import(await load('bookingLock.ts'))
const acc = { upload: false, invoices: true, accounts: true, locked: false }, docs = { upload: true, invoices: false, accounts: false, locked: false }
assert.equal(mayUploadOnStep('LINE_LOCAL_INV', acc), true); assert.equal(mayUploadOnStep('MBL_DRAFT', acc), true, 'an open booking shows the button to everybody (30 Dec)')
assert.equal(mayUploadOnStep('MBL_DRAFT', docs), true); assert.equal(mayUploadOnStep('LINE_LOCAL_INV', docs), true)
for (const s of LATE_PAPERS) { assert.equal(mayUploadOnStep(s, { ...acc, locked: true }), true, `${s} after the close, by Accounts`); assert.equal(mayUploadOnStep(s, { ...docs, locked: true }), false, `${s} after the close, by others`) }
for (const s of ['MBL', 'HBL', 'DO', 'CUST_LOCAL_INV', 'CUST_FREIGHT_INV']) assert.equal(mayUploadOnStep(s, { upload: true, invoices: true, accounts: true, locked: true }), false, `${s} stays shut`)

// 2. empty and fake files
const u = await import(await load('uploadRules.ts'))
const file = (name, bytes, type = 'application/pdf') => new File([bytes], name, { type })
assert.equal(u.uploadProblem(file('a.pdf', '')), 'This file is empty.'); assert.equal(u.uploadProblem(file('a.pdf', '%PDF-1.4')), null)
assert.match(await u.fakeProblem(file('a.pdf', 'hello')), /not a PDF that can be opened/); assert.equal(await u.fakeProblem(file('a.pdf', '\n%PDF-1.4 x')), null, 'a little before the heading is fine')
assert.equal(await u.fakeProblem(file('photo.pdf', new Uint8Array([0xff, 0xd8, 0xff, 1]))), null, 'a photo with the wrong ending is still a photo')
assert.match(await u.fakeProblem(file('a.xlsx', 'a,b', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')), /Excel/); assert.equal(await u.fakeProblem(file('a.xlsx', new Uint8Array([0xd0, 0xcf, 0x11]), '')), null, 'with a password')
assert.equal(await u.fakeProblem(file('list.igm', 'x', 'text/plain')), null); const fd = new FormData(); fd.append('', file('a.pdf', 'hello')); assert.match(await u.fakeBodyProblem(fd), /PDF/)

// 3. the typed details against the paper
const li = await import(await load('lineInvoiceRead.ts', { './supabaseClient': stub('export const supabase = {}'), './lineInvoice': stub('export const chargeText = () => "", readLineInvoice = () => null') }))
const form = (x) => ({ vendor: 'V', no: 'TEST1', date: '2026-12-01', due: '2026-12-15', currency: 'INR', taxable: '10000', gst: '1800', total: '11800', ...x })
const read = { vendor: 'V', no: 'TEST-1', date: '2026-12-01', due: '2026-12-15', currency: 'INR', taxable: 10000, gst: 1800, total: 11800, bl: null, boxes: [], charges: [], kind: null }, day = '2026-12-29'
assert.deepEqual(li.formNotes(form(), read, day), [], 'right: nothing is said'); assert.deepEqual(li.formNotes(form({ no: '', total: '' }), read, day), [], 'left open: nothing is said')
assert.deepEqual(li.formNotes(form({ total: '1,18,000', gst: '' }), read, day), ['You typed total 1,18,000; the invoice says 11,800.'])
assert.deepEqual(li.formNotes(form({ currency: 'USD', no: 'TEST2' }), read, day), ['You typed TEST2; the invoice says TEST-1.', 'You typed USD; the invoice says INR.'])
assert.deepEqual(li.formNotes(form({ date: '2028-12-31', due: '', taxable: '100', gst: '18', total: '200' }), null, day), ['The invoice date 31/12/2028 is in the future.', '100 and GST 18 make 118, not 200. Check them against the invoice.'])
assert.deepEqual(li.formNotes(form({ due: '2020-01-04' }), null, day), ['The due date 04/01/2020 is before the invoice date.'])

// 4. another paper than the row it goes to, another booking's paper
const sort = await load('dropSort.ts', { './dropText': await load('dropText.ts') }), d = await import(sort), p = await import(await load('paperLook.ts', { './dropSort.ts': sort }))
const page = (rows) => rows.map((t, i) => ({ y: 800 - i * 14 - 10000, cells: [{ x: 30, text: t }], text: t })), as = (chosen, rows) => p.readsAs(chosen, d.sortType('scan.pdf', page(rows)))
const hbl = ['KINETIC LINE PRIVATE LIMITED', 'BILL OF LADING']
assert.equal(as('DO', hbl), 'HBL'); assert.equal(as('HBL', hbl), null); assert.equal(as('HBL', [...hbl, 'DRAFT']), null, 'the draft rule asks for itself'); assert.equal(as('DO', ['DELIVERY ORDER']), null); assert.equal(as('DO', ['hello']), null, 'not certain: nothing is asked')
const own = { ref: 'KLNVO2627000062', boxes: ['CSQU3054383'] }
assert.match(p.nvPaperNote('x.pdf', page(['MAERSK LINE', 'BILL OF LADING']), 'DO', own), /reads as MBL, not DO/); assert.equal(p.nvPaperNote('x.pdf', page(['DELIVERY ORDER', 'KLNVO2627000062', 'CSQU3054383']), 'DO', own), null)
assert.match(p.nvPaperNote('x.pdf', page(['DELIVERY ORDER', 'KLNVO2627000001']), 'DO', own), /names KLNVO2627000001/); assert.match(p.nvPaperNote('x.pdf', page(['DELIVERY ORDER', 'MSKU9070323']), 'DO', own), /None of the containers/)
const mbl = (o) => ({ no: 'COSU1234567890', text: 'B/L COSU1234567890', boxes: ['MSKU9070323'], ...o })
assert.match(p.strangeBl('MBL', mbl(), { no: 'OOLU9876543210', boxes: [] }), /is number COSU1234567890/); assert.equal(p.strangeBl('MBL', mbl(), { no: 'COSU 1234567890', boxes: ['MSKU9070323'] }), null)
assert.match(p.strangeBl('MBL', mbl(), { no: null, boxes: ['CSQU3054383'] }), /None of the containers/); assert.equal(p.strangeBl('MBL', null, { no: 'X', boxes: [] }), null, 'not read: nothing is said')
console.log('papers: ok')
