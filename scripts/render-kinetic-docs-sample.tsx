// Renders every Kinetic Line format in a short and a long version, with obviously sample data (scripts/kineticSampleData.ts),
// so the layouts can be checked without a booking. Dev tool only.
//
//   npx rolldown scripts/render-kinetic-docs-sample.tsx --format cjs --platform node --file .tmpbuild/kl.cjs -e react -e @react-pdf/renderer
//   node .tmpbuild/kl.cjs <outdir> [filter]
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Font } from '@react-pdf/renderer'
import type { Fonts } from '../src/lib/pdf/templates/InvoiceDocument'
import { klOpDocBlob } from '../src/lib/pdf/kinetic/klOpDocs'
import { opSnap } from './kineticSampleData'

const dir = process.argv[2] ?? '.'
const only = process.argv[3] ?? ''
mkdirSync(dir, { recursive: true })
Font.registerHyphenationCallback((w) => [w])
Font.register({ family: 'Inter', fonts: [{ src: 'public/fonts/Inter-Regular.woff', fontWeight: 400 }, { src: 'public/fonts/Inter-Bold.woff', fontWeight: 700 }, { src: 'public/fonts/Inter-ExtraBold.woff', fontWeight: 800 }] })
const f: Fonts = { reg: 'Inter', bold: 'Inter', extra: 'Inter', inter: true }
const logo = 'data:image/png;base64,' + readFileSync('public/brand/kinetic-line.png').toString('base64')

const jobs: [string, () => Promise<Blob>][] = []
for (const long of [false, true]) {
  const v = long ? 'long' : 'short'
  jobs.push([`CRO-${v}`, () => klOpDocBlob(opSnap('cro', long, logo), f, 'SAMPLE')])
  jobs.push([`Onboard-${v}`, () => klOpDocBlob(opSnap('onboard', long, logo), f, 'SAMPLE')])
  jobs.push([`CAN-${v}`, () => klOpDocBlob(opSnap('can', long, logo), f, 'SAMPLE')])
  jobs.push([`DO-${v}`, () => klOpDocBlob(opSnap('do', long, logo), f, 'SAMPLE')])
  jobs.push([`Offloading-${v}`, () => klOpDocBlob(opSnap('offloading', long, logo), f, 'SAMPLE')])
}

void (async () => {
  for (const [name, run] of jobs) {
    if (only && !name.toLowerCase().includes(only.toLowerCase())) continue
    const b = await run()
    writeFileSync(`${dir}/${name}.pdf`, Buffer.from(await b.arrayBuffer()))
    console.log(name)
  }
})()
