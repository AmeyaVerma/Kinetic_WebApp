import { Document, Page, View, Text, Image, Font } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import { money } from '../../invoiceCalc'
import type { InvoiceSnapshot } from '../invoiceSnapshot'

const KEEP_LOWER = new Set(['AND', 'OF', 'THE'])
const titleCase = (s: string) =>
  s.split(/\s+/).map((w) => {
    const bare = w.replace(/[.,]/g, '')
    if (bare.length <= 3 && !['PVT', 'LTD', 'LLP'].includes(bare) && !KEEP_LOWER.has(bare)) return w
    return w.charAt(0) + w.slice(1).toLowerCase()
  }).join(' ')
export const forCompany = (legal: string) => `For ${titleCase(legal)}`

/**
 * The invoice PDF, built to docs/INVOICE_PDF_LAYOUT.md point for point (positions, sizes and colours measured from
 * RKS_invoice_format_SAMPLE.pdf). Header, boxes, terms and footer sit at the measured positions; the item table and
 * everything under it flows from the table header at y 311.2. A4 is 595.92 x 842.88 pt, content x 36.7 to 558.7.
 *
 * Font: Inter, self-hosted (public/fonts). Where the font files are not deployed yet it falls back to Helvetica, which
 * is close but NOT identical: the sample is only matched exactly once Inter is in place.
 */

export const C = {
  blue: '#0B45B5', ink: '#14213D', body: '#41536F', label: '#6B7A90', border: '#D3DBE6', row: '#E3E9F1', sumFill: '#EEF2F8', words: '#F1F5FB',
}

export const INTER_FILES = { regular: '/fonts/Inter-Regular.woff', bold: '/fonts/Inter-Bold.woff', extra: '/fonts/Inter-ExtraBold.woff' }
export type Fonts = { reg: string; bold: string; extra: string; inter: boolean }

/** Registers Inter when its files are deployed, else answers with Helvetica. Words are never hyphenated (the sample breaks lines between words only). */
export async function loadInvoiceFonts(): Promise<Fonts> {
  Font.registerHyphenationCallback((word) => [word])
  try {
    const head = await fetch(INTER_FILES.regular, { method: 'HEAD' })
    const type = head.headers.get('content-type') ?? ''
    if (head.ok && !type.includes('text/html')) {
      Font.register({ family: 'Inter', fonts: [{ src: INTER_FILES.regular, fontWeight: 400 }, { src: INTER_FILES.bold, fontWeight: 700 }, { src: INTER_FILES.extra, fontWeight: 800 }] })
      return { reg: 'Inter', bold: 'Inter', extra: 'Inter', inter: true }
    }
  } catch { /* fall through */ }
  return { reg: 'Helvetica', bold: 'Helvetica-Bold', extra: 'Helvetica-Bold', inter: false }
}

const at = (x: number, y: number, w?: number, h?: number) => ({ position: 'absolute' as const, left: x, top: y, ...(w !== undefined ? { width: w } : {}), ...(h !== undefined ? { height: h } : {}) })

export function InvoiceDocument({ s, f }: { s: InvoiceSnapshot; f: Fonts }) {
  const w = (weight: 400 | 700 | 800) => (f.inter ? { fontFamily: 'Inter', fontWeight: weight } : { fontFamily: weight === 400 ? f.reg : f.bold })
  const split = s.taxType === 'CGST_SGST'
  const igst = s.taxType === 'IGST'
  const exempt = s.taxType === 'ZERO_RATED_LUT'
  const cur = s.currency

  // Item table columns (pt). CGST + SGST and export change the tax columns; the width comes out of Description.
  type Col = { key: string; label: string; w: number; right: boolean }
  const cols: Col[] = [
    { key: 'n', label: '#', w: 21, right: false },
    { key: 'name', label: 'Description', w: 144.7, right: false },
    { key: 'sac', label: 'SAC', w: 39.7, right: false },
    { key: 'qty', label: 'Qty', w: 34.5, right: true },
    { key: 'uom', label: 'UOM', w: 27.7, right: false },
    { key: 'rate', label: `Rate (${cur})`, w: 54, right: true },
    { key: 'taxable', label: 'Taxable', w: 58.5, right: true },
  ]
  if (igst) cols.push({ key: 'gst', label: 'GST', w: 29.2, right: true }, { key: 'tax', label: 'Tax', w: 53.2, right: true })
  if (split) cols.push({ key: 'cgstp', label: 'CGST %', w: 32, right: true }, { key: 'cgst', label: 'CGST', w: 44, right: true }, { key: 'sgstp', label: 'SGST %', w: 32, right: true }, { key: 'sgst', label: 'SGST', w: 44, right: true })
  cols.push({ key: 'amount', label: 'Amount', w: 59.2, right: true })
  const used = cols.reduce((a, c) => a + c.w, 0)
  cols[1].w += 522 - used

  const cell = (k: string, l: InvoiceSnapshot['lines'][number]): string => {
    switch (k) {
      case 'n': return String(l.n)
      case 'sac': return l.sac
      case 'qty': return l.qty.toFixed(3)
      case 'uom': return l.uom
      case 'rate': return money(l.rate)
      case 'taxable': return money(l.taxable)
      case 'gst': return `${l.gstRate}%`
      case 'tax': return money(l.tax)
      case 'cgstp': case 'sgstp': return `${l.gstRate / 2}%`
      case 'cgst': return money(l.cgst)
      case 'sgst': return money(l.sgst)
      case 'amount': return money(l.amount)
      default: return ''
    }
  }


  const box = (x: number, y: number, wd: number, h: number, children: ReactNode) => (
    <View style={{ ...at(x, y, wd, h), borderWidth: 0.75, borderColor: C.border, borderRadius: 5 }}>{children}</View>
  )
  const sectionLabel = (t: string, x: number, y: number) => <Text style={{ ...at(x, y), ...w(700), fontSize: 7.4, color: C.label, letterSpacing: 0.8 }}>{t}</Text>
  const row = (label: string, value: string, x: number, y: number, vx: number, bold = false, vw = 200) => (
    <>
      <Text style={{ ...at(x, y), ...w(400), fontSize: 8.6, color: C.label }}>{label}</Text>
      <Text style={{ ...at(vx, y, vw), ...w(bold ? 700 : 400), fontSize: 8.6, color: C.ink }}>{value}</Text>
    </>
  )

  const company = s.company
  return (
    <Document title={`${s.title} ${s.details.number}`}>
      <Page size={[595.92, 842.88]} style={{ ...w(400), color: C.ink, fontSize: 8.6 }}>
        {s.proforma && (
          <View style={{ ...at(0, 330, 595.92), alignItems: 'center' }} fixed>
            <Text style={{ ...w(800), fontSize: 90, color: C.label, opacity: 0.08, transform: 'rotate(-35deg)' }}>PROFORMA</Text>
          </View>
        )}

        {/* Header */}
        {company.logoUrl ? (
          <Image src={company.logoUrl} style={{ ...at(38.6, 34.5, 153, 60), objectFit: 'contain', objectPosition: 'left top' }} />
        ) : null}
        <Text style={{ ...at(258.4, 35, 300), ...w(700), fontSize: 19, color: C.blue, textAlign: 'right', letterSpacing: 0.8 }}>{s.title}</Text>
        <Text style={{ ...at(258.4, 60, 300), ...w(400), fontSize: 8.6, color: C.body, textAlign: 'right' }}>Original for recipient</Text>
        <Text style={{ ...at(36.8, 100), ...w(700), fontSize: 9.6, color: C.ink }}>{company.legalName}</Text>
        {company.addressLines.slice(0, 2).map((ln, i) => (
          <Text key={i} style={{ ...at(36.8, 113 + i * 11, 290), ...w(400), fontSize: 8.2, color: C.body }}>{ln}</Text>
        ))}
        <Text style={{ ...at(36.8, 135), ...w(400), fontSize: 8.2, color: C.body }}>
          {company.gstin ? 'GSTIN ' : ''}
          {company.gstin ? <Text style={{ ...w(700), fontSize: 9.6, color: C.ink }}>{company.gstin}</Text> : null}
          {company.gstin ? '  ·  ' : ''}
          {company.pan ? `PAN ${company.pan}` : ''}
        </Text>
        <View style={{ ...at(36.7, 153.7, 522, 1.5), backgroundColor: C.blue }} />

        {/* Bill to / invoice details */}
        {box(37.1, 163.1, 256.5, 72, null)}
        {sectionLabel('BILL TO', 44.3, 169)}
        <Text style={{ ...at(44.3, 181, 242), ...w(700), fontSize: 8.6 }}>{s.billTo.name}</Text>
        <Text style={{ ...at(44.3, 193, 242), ...w(400), fontSize: 8.6 }}>{s.billTo.address}</Text>
        <Text style={{ ...at(44.3, 216, 242), ...w(400), fontSize: 8.6 }}>
          {s.billTo.gstin ? `GSTIN ${s.billTo.gstin}` : ''}{s.billTo.gstin && s.billTo.state ? '  ·  ' : ''}{s.billTo.state ? `State ${s.billTo.state}${s.billTo.stateCode ? ` (${s.billTo.stateCode})` : ''}` : ''}
        </Text>
        {box(301.9, 163.1, 256.5, 72, null)}
        {sectionLabel('INVOICE DETAILS', 309, 169)}
        {row('Invoice no.', s.details.number, 308.9, 181, 378.8)}
        {row('Date', s.details.date, 308.9, 193, 378.8)}
        {row('Place of supply', s.details.placeOfSupply, 308.9, 205, 378.8, false, 175)}
        {s.details.against ? row('Against', s.details.against, 308.9, 217, 380) : row('Booking', s.details.booking, 308.9, 217, 378.8)}

        {/* Shipment */}
        {box(37.1, 243.4, 521.2, 60, null)}
        {sectionLabel('SHIPMENT', 44.3, 249)}
        {row('Mode', s.shipment.mode, 44.3, 261, 95.8, false, 170)}
        {row('Origin', s.shipment.origin, 44.3, 273, 95.8, false, 170)}
        {row('Containers', s.shipment.containers, 44.3, 286, 95.8, false, 170)}
        {row('BL / AWB', s.shipment.blAwb, 291.3, 261, 362.8, false, 190)}
        {row('Destination', s.shipment.destination, 291.3, 273, 362.8, false, 190)}
        {row('Vessel / voyage', s.shipment.vesselVoyage, 291.3, 286, 362.8, false, 190)}

        {/* Items and everything under them flow from the table header */}
        <View style={{ ...at(36.7, 311.2, 522) }}>
          <View style={{ flexDirection: 'row', height: 18, backgroundColor: C.blue, alignItems: 'center' }}>
            {cols.map((c) => (
              <Text key={c.key} style={{ width: c.w, paddingHorizontal: 4, ...w(700), fontSize: 7.4, color: '#FFFFFF', textAlign: c.right ? 'right' : 'left' }}>{c.label}</Text>
            ))}
          </View>
          {s.lines.map((l) => (
            <View key={l.n} wrap={false} style={{ flexDirection: 'row', minHeight: 19.5, borderBottomWidth: 0.7, borderBottomColor: C.row, paddingTop: 3.8, paddingBottom: 3 }}>
              {cols.map((c) => (
                <View key={c.key} style={{ width: c.w, paddingHorizontal: 4 }}>
                  <Text style={{ ...w(400), fontSize: 8.6, color: C.ink, textAlign: c.right ? 'right' : 'left', letterSpacing: c.right ? 0.33 : 0 }}>{c.key === 'name' ? l.name : cell(c.key, l)}</Text>
                  {c.key === 'name' && l.narration ? <Text style={{ ...w(400), fontSize: 7.6, color: C.label }}>{l.narration}</Text> : null}
                  {c.key === 'name' && l.original ? <Text style={{ ...w(400), fontSize: 7.6, color: C.label }}>{l.original}</Text> : null}
                </View>
              ))}
            </View>
          ))}
          {cur !== 'INR' && s.exchangeRate ? <Text style={{ ...w(400), fontSize: 8.2, color: C.body, marginTop: 5 }}>Exchange rate: 1 {cur} = {s.exchangeRate} INR</Text> : null}
          {s.byCurrency ? <Text style={{ ...w(400), fontSize: 8.2, color: C.body, marginTop: 5 }}>Lines by currency: {s.byCurrency}. Totals are in {cur}.</Text> : null}
          {exempt ? <Text style={{ ...w(400), fontSize: 8.2, color: C.body, marginTop: 5 }}>Zero-rated supply under LUT {s.lut ?? ''}</Text> : null}

          <View wrap={false} style={{ flexDirection: 'row', marginTop: 8.2 }}>
            <View style={{ width: 285 }}>
              {!exempt && (
                <View>
                  <View style={{ flexDirection: 'row', height: 15.5, backgroundColor: C.sumFill, alignItems: 'center' }}>
                    <Text style={{ width: 70, paddingHorizontal: 4, ...w(700), fontSize: 7.8 }}>GST rate</Text>
                    <Text style={{ flex: 1, ...w(700), fontSize: 7.8, textAlign: 'right' }}>Taxable value</Text>
                    {igst && <Text style={{ width: 95.8, paddingHorizontal: 4, ...w(700), fontSize: 7.8, textAlign: 'right' }}>IGST</Text>}
                    {split && <><Text style={{ width: 55, ...w(700), fontSize: 7.8, textAlign: 'right' }}>CGST</Text><Text style={{ width: 55, paddingHorizontal: 4, ...w(700), fontSize: 7.8, textAlign: 'right' }}>SGST</Text></>}
                  </View>
                  {s.summary.map((r) => (
                    <View key={r.rate} style={{ flexDirection: 'row', height: 15.4, alignItems: 'center', borderBottomWidth: 0.7, borderBottomColor: C.row }}>
                      <Text style={{ width: 70, paddingHorizontal: 4, ...w(400), fontSize: 7.8 }}>{r.rate}%</Text>
                      <Text style={{ flex: 1, ...w(400), fontSize: 7.8, textAlign: 'right', letterSpacing: 0.3 }}>{money(r.taxable)}</Text>
                      {igst && <Text style={{ width: 95.8, paddingHorizontal: 4, ...w(400), fontSize: 7.8, textAlign: 'right', letterSpacing: 0.3 }}>{money(r.igst)}</Text>}
                      {split && <><Text style={{ width: 55, ...w(400), fontSize: 7.8, textAlign: 'right' }}>{money(r.cgst)}</Text><Text style={{ width: 55, paddingHorizontal: 4, ...w(400), fontSize: 7.8, textAlign: 'right' }}>{money(r.sgst)}</Text></>}
                    </View>
                  ))}
                </View>
              )}
              <View style={{ marginTop: 7.5, height: 33.7, backgroundColor: C.words, borderRadius: 5, paddingTop: 4.8, paddingLeft: 7, paddingRight: 18, paddingBottom: 0 }}>
                <Text style={{ ...w(400), fontSize: 8.6, lineHeight: 1.34 }}><Text style={w(700)}>Amount in words: </Text>{s.words}</Text>
              </View>
              <View style={{ marginTop: 7.5, height: 72, borderWidth: 0.75, borderColor: C.border, borderRadius: 5 }}>
                <Text style={{ position: 'absolute', left: 7.2, top: 4.0, ...w(700), fontSize: 7.4, color: C.label, letterSpacing: 0.8 }}>BANK DETAILS</Text>
                {([['Beneficiary', company.bank.beneficiary], ['Bank', company.bank.bank], ['Account no.', company.bank.account], ['IFSC / RTGS', company.bank.ifsc]] as const).map(([k, v], i) => (
                  <View key={k} style={{ position: 'absolute', left: 7.2, top: 17.6 + i * 12 - 2, flexDirection: 'row' }}>
                    <Text style={{ width: 57.4, ...w(400), fontSize: 8.6, color: C.label }}>{k}</Text>
                    <Text style={{ width: 215, ...w(700), fontSize: 8.6 }}>{v}</Text>
                  </View>
                ))}
              </View>
            </View>
            <View style={{ width: 228, marginLeft: 9 }}>
              {([['Taxable value', s.totals.taxable], ...(igst ? [['IGST', s.totals.igst]] : []), ...(split ? [['CGST', s.totals.cgst], ['SGST', s.totals.sgst]] : []), ['Round-off', s.totals.roundOff]] as [string, number][]).map(([k, v]) => (
                <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', height: 16.9, alignItems: 'center', borderBottomWidth: 0.7, borderBottomColor: C.row }}>
                  <Text style={{ ...w(400), fontSize: 8.6 }}>{k}</Text>
                  <Text style={{ ...w(700), fontSize: 8.6 }}>{money(v)}</Text>
                </View>
              ))}
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4.5 }}>
                <Text style={{ ...w(800), fontSize: 11.5, color: C.blue }}>Total ({cur})</Text>
                <Text style={{ ...w(800), fontSize: 11.5, color: C.blue }}>{money(s.totals.grand)}</Text>
              </View>
            </View>
          </View>
        </View>

        {/* Terms and footer */}
        <Text style={{ ...at(36.8, 688), ...w(700), fontSize: 7.6, color: C.label }}>Terms and conditions</Text>
        <View style={{ ...at(36.8, 700.5, 522) }}>
          {company.terms.map((t, i) => (
            <View key={i} style={{ flexDirection: 'row', marginBottom: 1.4 }}>
              <Text style={{ width: 9, ...w(400), fontSize: 7.6, color: C.label }}>{i + 1}.</Text>
              <Text style={{ flex: 1, ...w(400), fontSize: 7.6, color: C.label, lineHeight: 1.28 }}>{t}</Text>
            </View>
          ))}
        </View>
        <View style={{ ...at(36.7, 795.7, 522, 0.7), backgroundColor: C.border }} />
        {s.details.customerPo ? <Text style={{ ...at(36.8, 801, 300), ...w(700), fontSize: 7.6, color: C.label }}>Customer PO No.: {s.details.customerPo}</Text> : null}
        <Text style={{ ...at(258.4, 801, 300), ...w(700), fontSize: 7.6, color: C.label, textAlign: 'right' }}>{forCompany(company.legalName)}</Text>
      </Page>
    </Document>
  )
}
