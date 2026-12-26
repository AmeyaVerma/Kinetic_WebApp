// Fedrex: which tariff an invoice reads. A version whose saving stopped half way is never used (health check, 26 Dec 2026).   node tests/cfs/tariff.test.mjs
import assert from 'node:assert/strict'
import { containerServices } from '../../src/lib/cfs/charges.ts'
import { NOT_SAVED, customerTariff, jobTariff } from '../../src/lib/cfs/tariff.ts'
const t = (id, version, start_date, status, source = null) => ({ id, customer_id: 'c', customer_name: 'C', partner_code: 'MSWC', version, start_date, status, storage_rate: null, free_days: null, source })
const all = [t('v1', 1, '2026-01-01', 'old'), t('v2', 2, '2026-12-01', 'active'), t('v3', 3, '2026-12-27', 'old', NOT_SAVED)]
const on = (d, list = all) => customerTariff(list, 'c', 'MSWC', d)?.id ?? null
assert.deepEqual([on('2026-06-01'), on('2026-12-26'), on('2026-12-27'), on('2025-01-01')], ['v1', 'v2', 'v2', 'v2'])
assert.equal(on('2026-12-28', [t('x', 1, '2026-12-27', 'old', NOT_SAVED)]), null)
// the customer on the job order decides, never the billing party (Sandesh, 27 Dec): the billing party 'b' has a tariff, the customer 'k' none, so no rate comes
const two = [...all, { ...t('b1', 1, '2026-01-01', 'active'), customer_id: 'b', customer_name: 'B' }, { ...t('n1', 1, '2026-01-01', 'old'), customer_id: null, customer_name: 'N Ltd' }]
const jo = (customer_id, customer_name, tariff_id = null) => jobTariff(two, { customer_id, customer_name, tariff_id }, 'MSWC', '2026-12-26')?.id ?? null
assert.deepEqual([jo('c', 'C'), jo('k', 'K'), jo('k', 'K', 'b1'), jo('c', 'C', 'b1'), jo(null, 'n ltd', 'n1'), jo(null, null, 'b1'), jobTariff(two, null, 'MSWC', '2026-12-26')], ['v2', null, null, 'v2', 'n1', null, null])
// a customer without a tariff is no dead end: the services come without a rate, never as zero
const box = { id: 'x', container_no: 'TEST1234567', size: '20GP', cargo: 'General', delivery_type: null, rms: false, below25: false, above25: false, scan_type: 'NA', cfs_in_date: null, cfs_out_date: null, free_days: 0 }
const got = containerServices(box, { tariff_id: null, jo_type: 'DPD', delivery_type: 'loaded' }, { lines: [], addons: [], defs: [], storageRate: null, today: '2026-12-26' })
assert.ok(got.rows.length >= 4 && got.rows.every((r) => r.rate === null)); assert.match(got.notes.join(' '), /no tariff/)
console.log('cfs tariff: ok')
