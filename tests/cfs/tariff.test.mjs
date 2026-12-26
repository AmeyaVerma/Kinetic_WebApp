// Fedrex: which tariff an invoice reads. A version whose saving stopped half way is never used (health check, 26 Dec 2026).   node tests/cfs/tariff.test.mjs
import assert from 'node:assert/strict'
import { NOT_SAVED, customerTariff } from '../../src/lib/cfs/tariff.ts'
const t = (id, version, start_date, status, source = null) => ({ id, customer_id: 'c', customer_name: 'C', partner_code: 'MSWC', version, start_date, status, storage_rate: null, free_days: null, source })
const all = [t('v1', 1, '2026-01-01', 'old'), t('v2', 2, '2026-12-01', 'active'), t('v3', 3, '2026-12-27', 'old', NOT_SAVED)]
const on = (d, list = all) => customerTariff(list, 'c', 'MSWC', d)?.id ?? null
assert.deepEqual([on('2026-06-01'), on('2026-12-26'), on('2026-12-27'), on('2025-01-01')], ['v1', 'v2', 'v2', 'v2'])
assert.equal(on('2026-12-28', [t('x', 1, '2026-12-27', 'old', NOT_SAVED)]), null)
console.log('cfs tariff: ok')
