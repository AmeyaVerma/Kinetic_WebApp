// The Kinetic BL backside is Siddharth's own PDF, never changed: the file must stay byte for byte the one he sent.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import assert from 'node:assert'

const sum = createHash('sha256').update(readFileSync('src/lib/pdf/kinetic/blform/kl-bl-backside.pdf')).digest('hex')
const wanted = /KL_BACKSIDE_SHA256 = '([0-9a-f]{64})'/.exec(readFileSync('src/lib/pdf/blPdf.tsx', 'utf8'))?.[1]
assert.strictEqual(sum, '2017bb58f4cce844112f1ae88bf7045725f46515c31566616e3d0ff29f384bb5')
assert.strictEqual(wanted, sum)

// Every BL file is made by blPdfBlob, the one place that adds the backside.
for (const f of ['src/components/booking/DocumentMakerTab.tsx', 'src/components/booking/SigningPanel.tsx']) {
  assert.ok(!/pdf\(\s*<BlDocument/.test(readFileSync(f, 'utf8')), f + ' makes a BL file without blPdfBlob')
}
assert.ok(!/<(BlDocument|KlBlDocument)\b/.test(['src/components/kinetic/bl/BlPreview.tsx', 'src/components/kinetic/bl/BlMore.tsx', 'src/pages/kinetic/BlMakerPage.tsx'].map((f) => readFileSync(f, 'utf8')).join('')), 'the BL maker makes a BL file without blPdfBlob')
assert.ok(!/KL_BACKSIDE\b|kl-bl-backside(-grey)?\.png/.test(readFileSync('src/lib/pdf/templates/KlBlDocument.tsx', 'utf8') + readFileSync('src/components/kinetic/bl/BlMore.tsx', 'utf8')), 'the old drawn backside is used somewhere')
console.log('Kinetic BL backside: the file is unchanged and every BL file is made with it')
