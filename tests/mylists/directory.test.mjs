// The Master Tracker's contact sheets as companies: names filled down, offices and ports as codes, rates hung on their line. Made-up data only.
import assert from 'node:assert/strict'
import { byName, directory, heir, lanesOf, mails, phones, portOf, rolesOf, unnamed } from '../../src/lib/trackerDirectory.ts'
const sheet = (name, columns, rows) => ({ id: name, name, columns, rows: rows.map((cells, i) => ({ id: `${name}${i}`, pos: i, cells })) })

assert.deepEqual(['[Company name illegible in PDF]', 'beta', '', 'Alpha', '3 Star', '(no name)'].sort(byName), ['3 Star', 'Alpha', 'beta', '', '(no name)', '[Company name illegible in PDF]'].sort(byName))
assert.deepEqual(['[x]', 'Zed', 'alpha'].sort(byName), ['alpha', 'Zed', '[x]']); assert.ok(unnamed(' - ') && unnamed(null) && !unnamed('A1'))
assert.deepEqual(['Navi Mumbai', 'INMUN', 'far-east', 'Baroda', 'qnd'].map(portOf), ['NSA', 'MUN', 'Far East', 'Baroda', 'QND'])

const coc = sheet('COC', ['Line', 'Branch', 'Contact Person', 'Mobile', 'Email', 'Ports / Coverage'], [
  ['Line', 'Branch', 'Person', 'Mobile', 'Email', 'Ports'], ['Sample Line', 'Mumbai', 'Asha', '1', 'a@s.test', 'Jeddah/ sohar'], ['', 'Mundra', 'Ravi', '2', '', ''], ['', '', '', '', 'x@s.test', ''], ['Other - MLO', 'Hazira', 'Om', '3', '', ''], ['OTHER', 'Baroda', 'Uma', '4', '', '']])
const ops = sheet('Ops', ['#', 'Vessel Operator', 'POL', 'Contact Person', 'Number', 'Email', 'Port Rotation / Notes'], [['1', 'Star Feeder', 'BND/JEA', 'Zoya', '5', '', 'Only gulf, vessel for BND'], ['2', '', '', '', '', '', '']])
const agents = sheet('Agents', ['Country', 'Agent Name', 'Contact Person', 'Email / Contact', 'Notes'], [['China', 'Pro', 'Ivy', 'i@p.test', ''], ['China', '', 'Sue', 's@v.test', ''], ['Turkey', '', '', '', '']])
const rates = sheet('Rates', ['POL – POD', "20' (/TEU)", "40'", 'Line', 'Column 5', 'POL – POD (2)', "20' (/TEU) (2)", 'Line (2)'], [
  ['MUN - JOAQJ', '10', '20', 'Star', 'Valid till 31.08', 'NSA - AEKLF/JEA', '30', 'DPW'], ['NSA - CNQ', '', '', '', '', '', '', ''], ['POL – POD', "20' (/TEU)", 'Line', '', '', '', '', ''], ['BND - SOH', '40', 'Sample Line', '', '', '', '', ''], ['VESSEL', 'x', 'y', '', '', '', '', '']])
const imp = sheet('Imp', ['BND - JEA', 'JEA - NSA', 'Column 3', "20'", 'REF', "20' (2)", 'REF (2)'], [['', '', 'Star Feeder', '400', '900', '', ''], ['', 'Ship 1', 'Nobody', '', '', '', ''], ['Ship', 'Port', '15/08/2026 05:00', 'Sat', '', '', '']])
assert.equal(rolesOf(rates.columns), null); assert.equal(rolesOf(coc.columns).ports, 5); assert.equal(rolesOf(ops.columns).note, 6)
const d = directory([coc, ops, agents, rates, imp]), of = (n) => d.find((c) => c.name === n)
assert.deepEqual(d.map((c) => c.name), ['DPW', 'Other - MLO', 'Pro', 'Sample Line', 'Star Feeder', ''], 'headings skipped, one company once, the unnamed agent last')
assert.deepEqual([of('Sample Line').contacts.length, of('Sample Line').offices, of('Sample Line').handles], [3, ['NSA', 'MUN'], ['JED', 'SOH', 'BND']])
assert.equal(of('Other - MLO').contacts.length, 2); assert.deepEqual(of('Star Feeder').offices, ['BND', 'JEA'])
assert.deepEqual(of('Star Feeder').lanes.map((l) => [l.from, l.to, l.rates.map((r) => `${r.size} ${r.rate}`).join()]), [['MUN', 'AQJ', "20' 10,40' 20"], ['BND', 'JEA', "20' 400,REF 900"]])
assert.deepEqual(of('DPW').lanes.map((l) => l.to), ['KLF', 'JEA']); assert.equal(lanesOf(rates).length, 4)
assert.equal(d.flatMap((c) => c.contacts).length, 8, 'no contact is lost')
// the first row of a company goes: the next one takes the name, or it would fall to the company above
assert.deepEqual(heir(coc, 'COC1'), { row: 'COC2', col: 0, name: 'Sample Line' }); assert.equal(heir(coc, 'COC2'), null); assert.equal(heir(coc, 'COC4'), null)
assert.deepEqual([mails('A B <a@b.test>, c@d.test / e@f.test'), phones('+91 1/22 ; x')], [['a@b.test', 'c@d.test', 'e@f.test'], ['+91 1', '22']])
console.log('tracker directory: ok')
