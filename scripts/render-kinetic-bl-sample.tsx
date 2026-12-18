// Renders every Kinetic Line BL type (Draft, Original, Seaway, Surrender, RFS, and an Original as a scan copy) in a short
// and a long version, with obviously sample data, so the layouts can be checked without a booking. Dev tool only.
// The backside is the placeholder page here: the app prints the backside image saved in Company settings.
//
//   npx rolldown scripts/render-kinetic-bl-sample.tsx --format cjs --platform node --file <tmp>/bl.cjs -e react -e @react-pdf/renderer
//   node <tmp>/bl.cjs <outdir>
import { mkdirSync, writeFileSync } from 'node:fs'
import { Font, pdf } from '@react-pdf/renderer'
import { BlDocument } from '../src/lib/pdf/templates/BlFrontSheet'
import { blTestSnapshot } from '../src/lib/pdf/templates/blTestFixture'
import type { BlType } from '../src/lib/pdf/strings/bl'
import { LONG, SHORT } from './kineticSampleData'

const dir = process.argv[2] ?? '.'
mkdirSync(dir, { recursive: true })
Font.registerHyphenationCallback((w) => [w])

const party = (p: { name: string; address: string; gstin: string; trn: string }) =>
  [p.name, p.address, p.gstin ? 'GSTIN ' + p.gstin : '', p.trn ? 'TRN ' + p.trn : ''].filter(Boolean).join('\n').toUpperCase()

function snap(blType: BlType, long: boolean, printMode: 'Original' | 'Scan' = 'Original', sheet = false) {
  const P = long ? LONG : SHORT
  const s = blTestSnapshot({ blType, printMode, containerCount: long ? 44 : 2, useContainerSheet: sheet })
  return {
    ...s,
    blNumber: long ? 'SAMPLE-KLMTD2627000999' : 'SAMPLE-KLMTD2627000001',
    shipmentReference: long ? 'SAMPLE-KLB2627000999' : 'SAMPLE-KLB2627000001',
    consignor: party(P.shipper),
    consignee: party(P.consignee),
    notifyAddress: 'SAME AS CONSIGNEE',
    deliveryAgent: 'SAMPLE OVERSEAS AGENT LLC\nSAMPLE TOWER, SAMPLE ROAD\nJEBEL ALI, UAE',
    oceanVessel: 'SAMPLE VESSEL', voyageNo: '001W',
    packagesAndDescription: [String(s.containers.reduce((a, c) => a + c.packagesRaw, 0)) + ' PACKAGES', P.commodity, 'FREIGHT PREPAID',
      ...(long ? s.containers.map((c) => 'CONTAINER ' + c.containerNo + ' - ' + c.packages + ' PKGS') : [])].join('\n'),
    placeAndDateOfIssue: 'Mumbai, 17-12-2026',
  }
}

const jobs: [string, ReturnType<typeof snap>][] = []
for (const t of ['Draft', 'Original', 'Seaway', 'Surrender', 'RFS'] as BlType[]) {
  jobs.push([`BL-${t}-short`, snap(t, false)])
  jobs.push([`BL-${t}-long`, snap(t, true)])
}
jobs.push(['BL-Original-scan-copy-short', snap('Original', false, 'Scan')])
jobs.push(['BL-Original-long-with-container-sheet', snap('Original', true, 'Original', true)])

void (async () => {
  for (const [name, s] of jobs) {
    const b = await pdf(<BlDocument snapshot={s} />).toBlob()
    writeFileSync(`${dir}/${name}.pdf`, Buffer.from(await b.arrayBuffer()))
    console.log(name)
  }
})()
