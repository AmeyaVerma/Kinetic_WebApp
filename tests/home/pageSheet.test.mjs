// kr/124: what a page's Excel and PDF may hold, and how several lists share one sheet
import assert from 'node:assert/strict'
import { cutNotes, cutPageMoney, joinTables, trimTable } from '../../src/lib/pageSheet.ts'

const list = { title: 'Bookings', headers: ['', 'Booking', 'Amount', 'Profit', ''], rows: [['', 'B1', '₹100', '₹10', ''], ['', 'B2', '—', '—', '']] }
const t = trimTable(list)
assert.deepEqual(t.headers, ['Booking', 'Amount', 'Profit'])
assert.deepEqual(t.rows, [['B1', '₹100', '₹10'], ['B2', '—', '—']])

// Admin: everything; no profit tick: no profit column; no accounts tick: no amount either
assert.deepEqual(cutPageMoney([t], { amount: true, profit: true }), [t])
assert.deepEqual(cutPageMoney([t], { amount: true, profit: false })[0].headers, ['Booking', 'Amount'])
assert.deepEqual(cutPageMoney([t], { amount: false, profit: false })[0].rows, [['B1'], ['B2']])
assert.deepEqual(cutPageMoney([t], { amount: false, profit: true })[0].headers, ['Booking', 'Profit'])

// lists without column names: amounts are blanked, a line about profit goes whole, a list called Profit goes whole
const cards = { title: 'To do', headers: [], rows: [['Invoices', '₹5,000'], ['Gross profit', '₹900'], ['USD 40 due', 'B3'], ['Open bookings', '48']] }
const staff = cutPageMoney([{ title: 'Profit', headers: [], rows: [['This year', '₹1']] }, cards], { amount: false, profit: false })
assert.equal(staff.length, 1)
assert.deepEqual(staff[0].rows, [['Invoices', ''], ['', 'B3'], ['Open bookings', '48']])
assert.ok(!/₹|USD|profit/i.test(JSON.stringify(staff)))

// one table is a plain sheet; two stand under each other with their own headings
const one = joinTables([t])
assert.equal(one.repeatHead, false)
assert.deepEqual(one.rowKinds, ['row', 'row'])
const two = joinTables([t, { ...cards, total: ['Total', '1'] }, { ...cards }])
assert.equal(two.repeatHead, true)
assert.deepEqual(two.rowKinds.slice(0, 5), ['band', 'head', 'row', 'row', 'band'])
assert.equal(two.rows.filter((r) => r[0] === 'To do').length, 1)
assert.ok(two.rows.every((r) => r.length === two.cols.length))
assert.equal(two.spans.at(-1)[1], two.rows.length)

// the lines under the title (change 21): one with an amount or a profit stays off the file of someone who may not export those
const notes = ['Financial year 2026-27', 'We owe ₹6.48 L to 4 vendors', 'Shown: Profit · By customer']
assert.deepEqual(cutNotes(notes, { amount: true, profit: true }), notes)
assert.deepEqual(cutNotes(notes, { amount: false, profit: true }), [notes[0], notes[2]])
assert.deepEqual(cutNotes(notes, { amount: false, profit: false }), [notes[0]])
console.log('page sheet: all passed')
