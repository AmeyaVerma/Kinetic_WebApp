// Agent agreement rows, the agent SOA sheets and the surveyor's port invoice (26 Dec, SQL 3540 to 3543). Bundled by tests/kinetic/run.mjs.
import { blankCharge, chargeProblem, cleanCharges, copyDirection, nextCell, pasteCharges, shareSum } from '../../src/pages/kinetic/klAgreementRules.ts'
import { boxText, missingRates, ourSoaFiles, owes, rowsOf, soaFiles, sums } from '../../src/pages/kinetic/klSoa.ts'
import { ownPortAt, ownPortIn, portIs } from '../../src/lib/klOwnPorts.ts'
import { agentAsked, emptyNvForm, nvNeed, withAskedAgents } from '../../src/components/nvocc/nvoccRules.ts'
import { ourShare, pastePortRows, readPortInvoice, splitLump } from '../../src/lib/portInvoiceRead.ts'

let n = 0
const eq = (a, b, label) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${label}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); n++; console.log('ok ', label) }

// ── agreement rows ──
const thc = { ...blankCharge('Import'), chargeName: 'THC', rate20: '100', us: '20', agent: '30', port: '50' }
eq(chargeProblem(thc, [thc]), '', 'a full row is fine')
eq(chargeProblem({ ...thc, port: '40' }), 'The shares make 90%. They must add up to 100.', 'shares must make 100')
eq(chargeProblem(thc, [thc, { ...thc, chargeName: ' thc ' }]), 'THC is typed twice for import.', 'the same charge twice')
eq(chargeProblem({ ...thc, rate20: '' }), 'Type a rate, or a note such as "as per tariff".', 'a charge needs a rate or a note')
eq(chargeProblem(blankCharge('Import')), '', 'an empty row is no fault')
eq(shareSum({ us: '33.33', agent: '33.33', port: '33.34' }), 100, 'thirds add up')
eq(cleanCharges([blankCharge('Export'), { ...thc, rate20: '1,250.50', us: '20%' }]).map((c) => [c.rate_20, c.kinetic_share_pct]), [['1250.50', '20']].map(([a, b]) => [String(Number(a)), b]), 'commas and % go before saving')
eq(copyDirection([thc, { ...blankCharge('Export'), chargeName: 'BL fee', us: '100' }, blankCharge('Export')], 'Import').map((r) => `${r.direction} ${r.chargeName}`), ['Import THC', 'Export BL fee', 'Export THC'], 'import copied to export, empty rows go')
eq(copyDirection([thc, { ...thc, direction: 'Export', rate20: '7' }], 'Import').length, 2, 'a charge that is there already is not doubled')
const p1 = pasteCharges("Charge\t20'\t40'\tCurrency\tCollected by\tPrincipal %\tAgent %\tPort %\nTHC\t1,100\t1,650\tAED\tAgent\t20%\t30%\t50%\nDO fee\t\t\tUSD\tKinetic\t0.5\t0.5\t\n\t\t\t\t\t\t\t", 'Import')
eq(p1.rows.map((r) => [r.chargeName, r.rate20, r.rate40, r.currency, r.collectedBy, r.us, r.agent, r.port]), [['THC', '1100', '1650', 'AED', 'agent', '20', '30', '50'], ['DO fee', '', '', 'USD', 'kinetic', '50', '50', '0']], 'pasted with headings')
eq(pasteCharges('Charge\t20\t40\tCurrency\nTHC\t100\t200\tUSD', 'Import').rows.map((r) => [r.chargeName, r.rate20]), [['THC', '100']], 'a heading row with a plain 20 and 40 is not a charge')
eq(pasteCharges('Seal\t10\t10\t\tUSD\tAgent\t100', 'Export').rows.map((r) => [r.direction, r.chargeName, r.rate20, r.us, r.agent, r.port]), [['Export', 'Seal', '10', '100', '0', '0']], 'pasted without headings, the rest filled to 100')
eq(pasteCharges("Port %\tCharge\tImport/Export\tPer BL\n0\tBL fee\tExport\tas per tariff", 'Import').rows.map((r) => [r.direction, r.chargeName, r.rateBl, r.rateText]), [['Export', 'BL fee', '', 'as per tariff']], 'columns in another order, a rate in words')
eq([nextCell('Enter', 0, 2, 3), nextCell('ArrowUp', 0, 2, 3), nextCell('ArrowDown', 2, 1, 3)], [[1, 2], null, null], 'arrow keys in the grid')

// ── ports where we are the agent (3545): the same answers as tests/kinetic/own-ports-db.sql ──
const NS = { id: '1', name: 'Nhava Sheva', code: 'INNSA', spellings: ['nhava sheva', 'nhavasheva', 'nava sheva', 'nhava', 'jawaharlal nehru', 'jnpt', 'jnpa', 'nsa', 'injnp'], from: null, to: null }
const MU = { id: '2', name: 'Mundra', code: 'INMUN', spellings: ['mundra', 'adani mundra'], from: null, to: null }
const SA = { id: '3', name: 'Salalah', code: 'OMSLL', spellings: ['salalah'], from: '2026-11-01', to: '2026-11-30' }
eq(['NHAVA SHEVA', 'Nhava-Sheva', 'NHAVA SHEVA (INNSA)', 'Nhava Sheva, India', 'Jawaharlal Nehru (Nhava Sheva)', 'JNPT', 'INNSA1', ' mundra ', 'MUNDRA PORT SEZ', 'Port of Mundra', 'INMUN', 'JEBEL ALI', 'Mundrapur', 'Kristiansand', 'ICD TUMB', '', null].filter((p) => !portIs(p, NS) && !portIs(p, MU)), ['JEBEL ALI', 'Mundrapur', 'Kristiansand', 'ICD TUMB', '', null], 'our ports in every spelling')
eq(['2026-10-31', '2026-11-01', '2026-11-30', '2026-12-01'].map((d) => !!ownPortAt([NS, SA], 'SALALAH, OMAN', d)), [false, true, true, false], 'a port counts from its first to its last day')
eq([['2026-01-01', '2026-10-31'], ['2026-01-01', ''], ['2026-12-01', '']].map(([a, b]) => !!ownPortIn([NS, SA], 'Salalah', a, b)), [false, true, false], 'an agreement may stand only outside those days')
const nv = { ...emptyNvForm('2026-12-26'), originAgent: { id: 'a', name: 'A' }, destAgent: { id: 'b', name: 'B' } }
const asked = (o) => { const f = { ...nv, ...o, originAgent: { id: null, name: '' }, destAgent: { id: null, name: '' } }; return nvNeed('Basics', f, '2026-12-26').filter((x) => /agent/.test(x)).join(', ') }
eq([asked({ direction: 'Export' }), asked({ direction: 'Import' }), asked({ direction: 'Export', crossTrade: true }), asked({ direction: null })], ['destination agent', 'origin agent', 'origin agent, destination agent', 'origin agent, destination agent'], 'new booking: one outside agent for India, both for a cross trade')
eq([withAskedAgents({ ...nv, direction: 'Import' }), withAskedAgents({ ...nv, direction: 'Export' }), withAskedAgents({ ...nv, direction: 'Export', crossTrade: true })].map((f) => [f.originAgent.name, f.destAgent.name]), [['A', ''], ['', 'B'], ['A', 'B']], 'an agent left at the Indian end is not saved')
eq(agentAsked({ direction: 'Import', crossTrade: false }, 'dest'), false, 'an import asks no destination agent')

// ── SOA sheets ──
const L = (o) => ({ id: 'x', booking_id: 'b1', kind: 'local_charge', side: 'Export', charge: 'THC', what: 'THC', collected: null, ours: null, agent_share: null, port_share: null, agent_due: null, src_currency: null, src_amount: null, needs_rate: null, red: false, removed: false, edited: false, says: 'pending', ...o })
const sheet = { id: 's', ref: 'T-SOA', month: '2026-10-01', currency: 'USD', status: 'finalised', fx: {}, agent: { id: 'a', name: 'Test Agency' }, no_agent: [], agreements: [],
  bookings: [{ id: 'b1', ref: 'K1', date: '2026-10-05', side: 'Export', pol: 'A', pod: 'B', terms: 'Collect', n20: 2, n40: 1, etd: null, eta: null, bl: null }],
  lines: [L({ kind: 'freight_collect', collected: 1000, ours: 1000, agent_share: 0, port_share: 0 }), L({ collected: 200, ours: 40, agent_share: 60, port_share: 100 }), L({ kind: 'commission', agent_due: 25.5 }), L({ collected: 999, ours: 999, removed: true }), L({ booking_id: null, kind: 'manual', ours: 10, needs_rate: 'AED', red: true })],
  balance: { net: 1024.5, brought: [{ id: 'q', ref: 'Q', month: '2026-09-01', amount: -24.5 }], brought_total: -24.5, paid: 500, own_open: 500, left: 500, payments: [] } }
eq(sums(sheet.lines), { freight: 1000, locals: 200, collected: 1200, ours: 1050, agentShare: 60, portShare: 100, agentDue: 25.5, net: 1024.5 }, 'totals, a line taken off is left out')
eq(rowsOf(sheet).map((r) => [r.key, r.net, r.red]), [['b1', 1014.5, 0], ['none', 10, 1]], 'one row per booking, other lines last')
eq(boxText(sheet.bookings[0]), '2X20 + 1X40', 'containers in words')
eq(missingRates(sheet.lines), ['AED'], 'the rate still to type')
eq([owes(5, 'X'), owes(-5, 'X'), owes(0, 'X')], ['X owes us', 'We owe X', 'Nothing to settle'], 'who owes whom')
const f = soaFiles(sheet)
eq(f[0].foot, [['Net for the month', 1024.5], ['Brought forward from September 2026', -24.5], ['Paid by the agent', -500], ['Balance due to us (USD)', 500]], 'the foot adds up')
eq(f[0].foot.slice(0, 3).reduce((a, x) => a + x[1], 0), 500, 'net, brought and paid make the balance')
eq(f[1].rows.length, 4, 'the detailed sheet leaves out what was taken off')
if (/buy|profit|margin|slot/i.test(JSON.stringify(f))) throw new Error('a cost or profit word is in the agent file'); eq(true, true, 'no buy, slot cost or profit in the file')

const o = ourSoaFiles(sheet, [{ booking_id: 'b1', sales: 1000, slot: 400, other_costs: 100, margin: 500, missing: [] }])
eq([o[0].rows, o[0].total.slice(6, 10), JSON.stringify(o.slice(1)) === JSON.stringify(f)], [[['05/10/2026', 'K1', 'Export', 'A', 'B', '2X20 + 1X40', 1000, 400, 100, 500, '']], [1000, 400, 100, 500], true], 'our copy: a sheet of its own in front, the agent sheets unchanged')
eq(ourSoaFiles(sheet, [{ booking_id: 'b1', sales: 1000, slot: null, other_costs: 0, margin: null, missing: ['Slot cost'] }])[0].rows[0].slice(6), [1000, null, 0, null, 'Slot cost'], 'no margin while the slot cost is missing')

// ── port invoice ──
const line = (y, ...cells) => ({ y, cells: cells.map(([x, text]) => ({ x, text })), text: cells.map((c) => c[1]).join(' ') })
const table = [line(700, [40, 'TEST MARINE SURVEYORS']), line(680, [40, 'Invoice No: SV/2627/101'], [400, 'Invoice Date: 14/12/2026']),
  line(600, [40, 'Sr No'], [80, 'Container No'], [180, 'Size'], [240, 'Port Additional'], [340, 'Survey'], [460, 'Amount (INR)']),
  line(580, [40, '1'], [80, 'CSQU3054383'], [180, '20GP'], [245, '1,000.00'], [345, '250.00'], [465, '1,250.00']),
  line(560, [40, '2'], [80, 'MSCU 123456-6'], [180, '40HC'], [245, '2,000.00'], [345, '250.00'], [465, '2,250.00']),
  line(500, [340, 'Sub Total'], [465, '3,500.00']), line(480, [340, 'Total GST'], [465, '630.00']), line(460, [340, 'Grand Total'], [465, '4,130.00'])]
const r = readPortInvoice(table)
eq([r.vendor, r.no, r.date, r.taxable, r.gst, r.total, r.perContainer], ['TEST MARINE SURVEYORS', 'SV/2627/101', '2026-12-14', 3500, 630, 4130, true], 'heading of the invoice')
eq(r.rows.map((x) => [x.containerNo, x.size, x.charge, x.amount]), [['CSQU3054383', '20GP', 'Port additional', 1000], ['CSQU3054383', '20GP', 'Survey', 250], ['MSCU1234566', '40HC', 'Port additional', 2000], ['MSCU1234566', '40HC', 'Survey', 250]], 'a charge per container')
const lump = readPortInvoice([line(700, [40, 'Invoice No: SV/102'], [300, 'Invoice Date: 15/12/2026']), line(600, [40, 'Containers: CSQU3054383, MSCU1234566']), line(500, [40, 'Port charges'], [300, '3,000.00']), line(480, [40, 'Grand Total'], [300, '3,000.00'])])
eq([lump.perContainer, lump.rows.map((x) => x.containerNo), lump.rows.every((x) => x.amount === null), lump.taxable], [false, ['CSQU3054383', 'MSCU1234566'], true, 3000], 'a lump sum gives the containers without amounts')
eq(splitLump(1000, [{ size: '20GP' }, { size: '40HC' }], 'teu'), [333.33, 666.67], 'by TEU, to the paisa')
eq(splitLump(100, [{ size: '' }, { size: '' }, { size: '' }], 'equal'), [33.33, 33.33, 33.34], 'equal per container needs no size')
eq(splitLump(100, [{ size: '20' }, { size: '' }], 'teu'), null, 'by TEU cannot be done without a size')
eq(ourShare([{ amount: 1000, ours: true }], 3000, 540), { sum: 1000, ours: 1000, tax: 180, total: 1180, left: 2000 }, 'the tax does not grow while rows are missing')
eq(ourShare([{ amount: 1000, ours: true }, { amount: 2000, ours: false }], 3000, 540), { sum: 3000, ours: 1000, tax: 180, total: 1180, left: 0 }, 'our third and its tax')
eq(pastePortRows("CSQU 305438-3\t20GP\tPort charge\t1,000\nOther party\t2,000"), [{ containerNo: 'CSQU3054383', size: '20GP', charge: 'Port charge', amount: 1000 }, { containerNo: '', size: '', charge: 'Other party', amount: 2000 }], 'pasted from Excel')
console.log(`\n${n} checks passed (agreement, SOA sheets, port invoice)`)
