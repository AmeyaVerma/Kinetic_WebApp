// A freight certificate takes its freight terms from the House BL only (siddharth, 1 Jan 2027). Runs the two real lines of buildFcPayload and reads the window.
//   node tests/documents/freight-cert-terms.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const lib = readFileSync('src/lib/ffDocs.ts', 'utf8'), win = readFileSync('src/components/ff/IssueDocumentDialog.tsx', 'utf8'), pdf = readFileSync('src/lib/pdf/templates/FreightCertDocument.tsx', 'utf8')
const body = lib.slice(lib.indexOf('export async function buildFcPayload'), lib.indexOf('export function refreshFc'))
const line = body.match(/^\s*terms: (.+),$/m)?.[1]
assert.ok(line, 'the certificate has terms')
const terms = new Function('f', `return ${line}`)
assert.equal(terms({ hblFreightTerms: 'Collect', mblFreightTerms: 'Prepaid' }), 'Collect', 'HBL Collect, MBL Prepaid: Collect')
assert.equal(terms({ hblFreightTerms: 'Prepaid', mblFreightTerms: 'Collect' }), 'Prepaid', 'HBL Prepaid, MBL Collect: Prepaid')
assert.equal(terms({ mblFreightTerms: 'Prepaid' }), '', 'no HBL terms: blank, never the MBL')
assert.ok(win.includes('body.terms = (fresh as FcBody).terms'), 'an old draft or certificate does not keep other terms')
assert.ok(win.includes('terms: (fb as FcBody).terms }'), 'nor does a copy of an earlier certificate')
assert.ok(win.includes('value={fc.terms} disabled={!nv}'), 'the terms are not typed over')
assert.ok(lib.includes('plain: isRksCompany()') && pdf.includes("marginTop: 'auto'"), 'RKS has the sign and stamp at the foot of the page')
console.log('freight certificate terms: 8 checks passed')
