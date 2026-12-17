import { Document, Page, View, Text, Image, Font } from '@react-pdf/renderer'
import type { Styles } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import { money } from '../../invoiceCalc'
import type { InvoiceSnapshot } from '../invoiceSnapshot'
import { breakWider, fitSize, measure, sizeColumns, textWidth } from './fitText'
import { termLines } from '../termsText'

const KEEP_LOWER = new Set(['AND', 'OF', 'THE'])
const titleCase = (s: string) =>
  s.split(/\s+/).map((w) => {
    const bare = w.replace(/[.,]/g, '')
    if (bare.length <= 3 && !['PVT', 'LTD', 'LLP'].includes(bare) && !KEEP_LOWER.has(bare)) return w
    return w.charAt(0) + w.slice(1).toLowerCase()
  }).join(' ')
export const forCompany = (legal: string) => `For ${titleCase(legal)}`

/**
 * The invoice PDF, built to docs/INVOICE_PDF_LAYOUT.md (positions, sizes and colours measured from
 * RKS_invoice_format_SAMPLE.pdf). With values of normal length every block lands at its measured position. Nothing is
 * placed at a fixed height any more: each block flows from the one above, so a long address, name or value wraps inside
 * its own box, the box grows and everything under it moves down, onto a further page when needed (the item headings and
 * the footer repeat there). A4 is 595.92 x 842.88 pt, content x 36.7 to 558.7.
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
    { key: 'taxable', label: 'Taxable amount', w: 58.5, right: true },
  ]
  // 17 Dec (Ameya): the tax columns are named IGST, or CGST and SGST, as the customer's GSTIN decides; never just "GST"
  if (igst) cols.push({ key: 'gst', label: 'IGST %', w: 29.2, right: true }, { key: 'tax', label: 'IGST', w: 53.2, right: true })
  if (split) cols.push({ key: 'cgstp', label: 'CGST %', w: 32, right: true }, { key: 'cgst', label: 'CGST', w: 44, right: true }, { key: 'sgstp', label: 'SGST %', w: 32, right: true }, { key: 'sgst', label: 'SGST', w: 44, right: true })
  cols.push({ key: 'amount', label: 'Amount', w: 59.2, right: true })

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
  }  // columns sized to what they hold, so a long amount or code gets its room before anything is shrunk
  sizeColumns(cols, (c) => Math.max(...c.label.split(' ').map((wd) => textWidth(wd, 7.4, 0, true)), ...s.lines.map((l) => textWidth(cell(c.key, l), 8.6, c.right ? 0.33 : 0))))



  // Every block flows from the one above it, so a long value wraps inside its box and pushes the rest down instead of
  // printing over it. `bw` is the width the text has: a single word wider than that is broken inside (breakWider), any
  // other word is left whole. Amounts and codes shrink to fit their column (fig).
  type St = Styles[string]
  const isBold = (st: St) => Number(st.fontWeight ?? 400) >= 700 || String(st.fontFamily ?? '').includes('Bold')
  const T = ({ style, bw, children }: { style: St; bw?: number; children?: ReactNode }) => (
    <Text hyphenationCallback={bw ? breakWider(bw, Number(style.fontSize ?? 8.6), Number(style.letterSpacing ?? 0), isBold(style)) : undefined} style={style}>{children}</Text>
  )
  const boxStyle = { borderWidth: 0.75, borderColor: C.border, borderRadius: 5 }
  const sectionLabel = (t: string) => <T style={{ ...w(700), fontSize: 7.4, lineHeight: 1.21, color: C.label, letterSpacing: 0.8, marginBottom: 3 }}>{t}</T>
  /** A label and its value on one line; a long value wraps under itself and the row grows. */
  const row = (label: string, value: string, labelW: number, valueW: number, bold = false) => (
    <View style={{ flexDirection: 'row', marginBottom: 1.6 }}>
      <T bw={labelW - 3} style={{ width: labelW, paddingRight: 3, ...w(400), fontSize: 8.6, lineHeight: 1.21, color: C.label }}>{label}</T>
      <T bw={valueW} style={{ flex: 1, ...w(bold ? 700 : 400), fontSize: 8.6, lineHeight: 1.21, color: C.ink }}>{value}</T>
    </View>
  )
  /** A one-line figure that shrinks to fit `width` points. */
  const fig = (text: string, width: number, size: number, style: St = {}, ls = 0, bold = false) => {
    const fs = fitSize(text, width, size, ls, bold)
    // it only breaks when even the smallest size does not fit
    const tooWide = measure(text, fs, ls, bold) > width
    return <T bw={tooWide ? width : undefined} style={{ ...style, fontSize: fs, letterSpacing: ls }}>{text}</T>
  }

  const company = s.company
  const DV = 173 // value width in the Invoice details box
  // GSTIN and state share a line when they fit on it, else each takes its own line
  const gstPart = s.billTo.gstin ? `GSTIN ${s.billTo.gstin}` : ''
  const statePart = s.billTo.state ? `State ${s.billTo.state}${s.billTo.stateCode ? ` (${s.billTo.stateCode})` : ''}` : ''
  const taxLines = gstPart && statePart && textWidth(`${gstPart}  ·  ${statePart}`, 8.6) > 242 ? [gstPart, statePart] : [[gstPart, statePart].filter(Boolean).join('  ·  ')].filter(Boolean)
  // the terms block ends at the foot of the page; padding under it lifts its top to y 688 when it is short enough
  const terms = termLines(company.terms)
  const termsH = 12.5 + terms.reduce((h, t) => h + Math.max(1, Math.ceil(textWidth(t.plain, 7.6, 0, t.parts.some((p) => p.bold)) / (t.sub ? 500 : 509))) * 7.6 * 1.28 + 1.4, 0)
  const termsPad = Math.max(0, 786.88 - 688 - termsH)
  return (
    <Document title={`${s.title} ${s.details.number}`}>
      <Page size={[595.92, 842.88]} style={{ ...w(400), color: C.ink, fontSize: 8.6, paddingTop: 34.5, paddingLeft: 36.7, paddingRight: 37.2, paddingBottom: 56 }}>
        {s.proforma && (
          <View style={{ ...at(0, 330, 595.92), alignItems: 'center' }} fixed>
            <Text style={{ ...w(800), fontSize: 90, color: C.label, opacity: 0.08, transform: 'rotate(-35deg)' }}>PROFORMA</Text>
          </View>
        )}

        {/* Header */}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', minHeight: 65.5 }}>
          <View style={{ width: 153 }}>
            {company.logoUrl ? <Image src={company.logoUrl} style={{ width: 153, height: 60, marginLeft: 1.9, objectFit: 'contain', objectPosition: 'left top' }} /> : null}
          </View>
          <View style={{ width: 300, alignItems: 'flex-end', paddingTop: 0.5 }}>
            <T bw={300} style={{ ...w(700), fontSize: 19, lineHeight: 1.21, color: C.blue, textAlign: 'right', letterSpacing: 0.8 }}>{s.title}</T>
            <T style={{ ...w(400), fontSize: 8.6, lineHeight: 1.21, color: C.body, textAlign: 'right', marginTop: 2 }}>Original for recipient</T>
          </View>
        </View>
        <View style={{ paddingLeft: 0.1 }}>
          <T bw={522} style={{ ...w(700), fontSize: 9.6, lineHeight: 1.21, color: C.ink, marginBottom: 1.4 }}>{company.legalName}</T>
          {company.addressLines.slice(0, 2).map((ln, i) => (
            <T key={i} bw={522} style={{ ...w(400), fontSize: 8.2, lineHeight: 1.21, color: C.body, marginBottom: 1.1 }}>{ln}</T>
          ))}
          <T bw={522} style={{ ...w(400), fontSize: 8.2, color: C.body }}>
            {company.gstin ? 'GSTIN ' : ''}
            {company.gstin ? <Text style={{ ...w(700), fontSize: 9.6, color: C.ink }}>{company.gstin}</Text> : null}
            {company.gstin ? '  ·  ' : ''}
            {company.pan ? `PAN ${company.pan}` : ''}
          </T>
        </View>
        <View style={{ height: 1.5, marginTop: 7, backgroundColor: C.blue }} />

        {/* Bill to / invoice details: the two boxes share one height, the taller content sets it */}
        <View style={{ flexDirection: 'row', marginTop: 7.9, marginLeft: 0.4 }}>
          <View style={{ ...boxStyle, width: 256.5, minHeight: 72, paddingTop: 5.4, paddingLeft: 7.2, paddingRight: 7.3, paddingBottom: 5 }}>
            {sectionLabel('BILL TO')}
            <T bw={242} style={{ ...w(700), fontSize: 8.6, lineHeight: 1.21 }}>{s.billTo.name}</T>
            <T bw={242} style={{ ...w(400), fontSize: 8.6, lineHeight: 1.21, marginTop: 1.6 }}>{s.billTo.address}</T>
            {taxLines.map((t, i) => <T key={i} bw={242} style={{ ...w(400), fontSize: 8.6, lineHeight: 1.21, marginTop: i === 0 ? 2.2 : 0.6 }}>{t}</T>)}
          </View>
          <View style={{ ...boxStyle, width: 256.5, minHeight: 72, marginLeft: 8.3, paddingTop: 5.4, paddingLeft: 7, paddingRight: 4.6, paddingBottom: 5 }}>
            {sectionLabel('INVOICE DETAILS')}
            {row('Invoice no.', s.details.number, 69.9, DV)}
            {row('Date', s.details.date, 69.9, DV)}
            {row('Place of supply', s.details.placeOfSupply, 69.9, DV)}
            {s.details.against ? row('Against', s.details.against, 69.9, DV) : row('Booking', s.details.booking, 69.9, DV)}
          </View>
        </View>

        {/* Shipment: each line holds a left and a right pair, so a long value pushes both sides down together.
            17 Dec (Ameya): HBL No. in place of BL / AWB, POL and POD in place of Origin and Destination, plus FPOD, Shipper,
            Consignee and the container numbers (on a line of their own, as a booking can have many). */}
        <View style={{ ...boxStyle, marginTop: 8.3, marginLeft: 0.4, width: 521.2, minHeight: 60, paddingTop: 5.1, paddingLeft: 7.2, paddingRight: 7.2, paddingBottom: 4 }}>
          {sectionLabel('SHIPMENT')}
          {([['Mode', s.shipment.mode, 'HBL No.', s.shipment.hblNo], ['POL', s.shipment.pol, 'POD', s.shipment.pod], ['FPOD', s.shipment.fpod, 'Vessel / voyage', s.shipment.vesselVoyage], ['Shipper', s.shipment.shipper, 'Consignee', s.shipment.consignee]] as const).map(([lk, lv, rk, rv]) => (
            <View key={lk} style={{ flexDirection: 'row' }}>
              <View style={{ width: 247, paddingRight: 25.5 }}>{row(lk, lv, 51.5, 170)}</View>
              <View style={{ flex: 1 }}>{row(rk, rv, 71.5, 186.5)}</View>
            </View>
          ))}
          {row('Containers', s.shipment.containers, 51.5, 455)}
        </View>

        {/* Items and everything under them; the column headings repeat at the top of each further page */}
        <View style={{ marginTop: 7.8 }}>
          <View fixed style={{ flexDirection: 'row', minHeight: 18, backgroundColor: C.blue, alignItems: 'center' }}>
            {cols.map((c) => (
              <T key={c.key} bw={c.w - 8} style={{ width: c.w, paddingHorizontal: 4, ...w(700), fontSize: fitSize(c.label, c.w - 8, 7.4, 0, true, 6.4), color: '#FFFFFF', textAlign: c.right ? 'right' : 'left' }}>{c.label}</T>
            ))}
          </View>
          {s.lines.map((l) => (
            <View key={l.n} wrap={false} style={{ flexDirection: 'row', minHeight: 19.5, borderBottomWidth: 0.7, borderBottomColor: C.row, paddingTop: 3.8, paddingBottom: 3 }}>
              {cols.map((c) => (
                <View key={c.key} style={{ width: c.w, paddingHorizontal: 4 }}>
                  {c.key === 'name'
                    ? <T bw={c.w - 8} style={{ ...w(400), fontSize: 8.6, color: C.ink }}>{l.name}</T>
                    : fig(cell(c.key, l), c.w - 8, 8.6, { ...w(400), color: C.ink, textAlign: c.right ? 'right' : 'left' }, c.right ? 0.33 : 0)}
                  {c.key === 'name' && l.narration ? <T bw={c.w - 8} style={{ ...w(400), fontSize: 7.6, color: C.label }}>{l.narration}</T> : null}
                  {c.key === 'name' && l.original ? <T bw={c.w - 8} style={{ ...w(400), fontSize: 7.6, color: C.label }}>{l.original}</T> : null}
                </View>
              ))}
            </View>
          ))}
          {cur !== 'INR' && s.exchangeRate ? <T bw={522} style={{ ...w(400), fontSize: 8.2, color: C.body, marginTop: 5 }}>Exchange rate: 1 {cur} = {s.exchangeRate} INR</T> : null}
          {s.byCurrency ? <T bw={522} style={{ ...w(400), fontSize: 8.2, color: C.body, marginTop: 5 }}>Lines by currency: {s.byCurrency}. Totals are in {cur}.</T> : null}
          {exempt ? <T bw={522} style={{ ...w(400), fontSize: 8.2, color: C.body, marginTop: 5 }}>Zero-rated supply under LUT {s.lut ?? ''}</T> : null}
        </View>

        <View wrap={false} style={{ flexDirection: 'row', marginTop: 8.2 }}>
          <View style={{ width: 285 }}>
            {!exempt && (
              <View>
                <View style={{ flexDirection: 'row', minHeight: 15.5, backgroundColor: C.sumFill, alignItems: 'center' }}>
                  <T style={{ width: 70, paddingHorizontal: 4, ...w(700), fontSize: 7.8 }}>GST rate</T>
                  <T style={{ flex: 1, ...w(700), fontSize: 7.8, textAlign: 'right' }}>Taxable amount</T>
                  {igst && <T style={{ width: 95.8, paddingHorizontal: 4, ...w(700), fontSize: 7.8, textAlign: 'right' }}>IGST</T>}
                  {split && <><T style={{ width: 55, ...w(700), fontSize: 7.8, textAlign: 'right' }}>CGST</T><T style={{ width: 55, paddingHorizontal: 4, ...w(700), fontSize: 7.8, textAlign: 'right' }}>SGST</T></>}
                </View>
                {s.summary.map((r) => {
                  const taxableW = 285 - 70 - (igst ? 95.8 : 0) - (split ? 110 : 0)
                  return (
                    <View key={r.rate} style={{ flexDirection: 'row', minHeight: 15.4, alignItems: 'center', borderBottomWidth: 0.7, borderBottomColor: C.row }}>
                      <View style={{ width: 70, paddingHorizontal: 4 }}>{fig(`${r.rate}%`, 62, 7.8, w(400))}</View>
                      <View style={{ flex: 1 }}>{fig(money(r.taxable), taxableW, 7.8, { ...w(400), textAlign: 'right' }, 0.3)}</View>
                      {igst && <View style={{ width: 95.8, paddingHorizontal: 4 }}>{fig(money(r.igst), 87.8, 7.8, { ...w(400), textAlign: 'right' }, 0.3)}</View>}
                      {split && <><View style={{ width: 55, paddingLeft: 4 }}>{fig(money(r.cgst), 51, 7.8, { ...w(400), textAlign: 'right' })}</View><View style={{ width: 55, paddingHorizontal: 4 }}>{fig(money(r.sgst), 47, 7.8, { ...w(400), textAlign: 'right' })}</View></>}
                    </View>
                  )
                })}
              </View>
            )}
            <View style={{ marginTop: 7.5, minHeight: 33.7, backgroundColor: C.words, borderRadius: 5, paddingTop: 4.8, paddingLeft: 7, paddingRight: 18, paddingBottom: 4 }}>
              <T bw={260} style={{ ...w(400), fontSize: 8.6, lineHeight: 1.34 }}><Text style={w(700)}>Amount in words: </Text>{s.words}</T>
            </View>
            {/* the bank box only when the terms do not carry the bank lines themselves (RKS's terms do, 17 Dec) */}
            {!company.termsCarryBank && <View style={{ ...boxStyle, marginTop: 7.5, minHeight: 72, paddingTop: 4, paddingLeft: 7.2, paddingRight: 6, paddingBottom: 4 }}>
              <T style={{ ...w(700), fontSize: 7.4, lineHeight: 1.21, color: C.label, letterSpacing: 0.8, marginBottom: 1.1 }}>BANK DETAILS</T>
              {([['Beneficiary', company.bank.beneficiary], ['Bank', company.bank.bank], ['Account no.', company.bank.account], ['IFSC / RTGS', company.bank.ifsc]] as const).map(([k, v]) => (
                <View key={k} style={{ flexDirection: 'row', marginBottom: 1.6 }}>
                  <T style={{ width: 57.4, ...w(400), fontSize: 8.6, lineHeight: 1.21, color: C.label }}>{k}</T>
                  <T bw={212} style={{ flex: 1, ...w(700), fontSize: 8.6, lineHeight: 1.21 }}>{v}</T>
                </View>
              ))}
            </View>}
          </View>
          <View style={{ width: 228, marginLeft: 9 }}>
            {([['Taxable amount', s.totals.taxable], ...(igst ? [['IGST', s.totals.igst]] : []), ...(split ? [['CGST', s.totals.cgst], ['SGST', s.totals.sgst]] : []), ['Round-off', s.totals.roundOff]] as [string, number][]).map(([k, v]) => (
              <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', minHeight: 16.9, alignItems: 'center', borderBottomWidth: 0.7, borderBottomColor: C.row }}>
                <T style={{ ...w(400), fontSize: 8.6 }}>{k}</T>
                {fig(money(v), 150, 8.6, w(700), 0, true)}
              </View>
            ))}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4.5 }}>
              <T style={{ ...w(800), fontSize: 11.5, color: C.blue }}>Total ({cur})</T>
              {fig(money(s.totals.grand), 150, 11.5, { ...w(800), color: C.blue }, 0, true)}
            </View>
          </View>
        </View>

        {/* Terms: at y 688 as in the sample when the page has room, else straight after the totals (on a new page if they do not fit) */}
        <View style={{ flexGrow: 1, minHeight: 10 }} />
        <View wrap={false} style={{ paddingLeft: 0.1, paddingBottom: termsPad }}>
          <T style={{ ...w(700), fontSize: 7.6, lineHeight: 1.21, color: C.label, marginBottom: 3.3 }}>{company.termsCarryBank ? 'TERMS & CONDITIONS:' : 'Terms and conditions'}</T>
          {/* numbered terms; a "○" term is a sub-point (no number) and **text** prints bold, exactly as typed in Settings */}
          {terms.map((t, i) => (
            <View key={i} style={{ flexDirection: 'row', marginBottom: 1.4 }}>
              {/* the ○ is drawn, not typed: the fallback font has no such character */}
              {t.sub
                ? <View style={{ width: 9, paddingTop: 2.6 }}><View style={{ width: 3.8, height: 3.8, borderWidth: 0.6, borderColor: C.label, borderRadius: 1.9 }} /></View>
                : <Text style={{ width: 13, ...w(400), fontSize: 7.6, color: C.label }}>{t.num}</Text>}
              <T bw={t.sub ? 500 : 509} style={{ flex: 1, ...w(400), fontSize: 7.6, color: C.label, lineHeight: 1.28 }}>
                {t.parts.map((p, j) => (p.bold ? <Text key={j} style={{ ...w(700), color: C.ink }}>{p.t}</Text> : p.t))}
              </T>
            </View>
          ))}
        </View>

        {/* Footer on every page */}
        <View fixed style={{ ...at(36.7, 795.7, 522, 0.7), backgroundColor: C.border }} />
        <View fixed style={{ ...at(36.8, 801, 522), flexDirection: 'row' }}>
          <View style={{ flex: 1, paddingRight: 8 }}>
            {s.details.customerPo ? <T bw={219} style={{ ...w(700), fontSize: 7.6, color: C.label }}>Customer PO No.: {s.details.customerPo}</T> : null}
          </View>
          {/* page numbers only when the invoice runs to more than one page */}
          <Text style={{ width: 60, ...w(400), fontSize: 7.6, color: C.label, textAlign: 'center' }} render={({ pageNumber, totalPages }) => (totalPages > 1 ? `Page ${pageNumber} of ${totalPages}` : '')} />
          <View style={{ flex: 1, paddingLeft: 8 }}>
            <T bw={223} style={{ ...w(700), fontSize: 7.6, color: C.label, textAlign: 'right' }}>{forCompany(company.legalName)}</T>
          </View>
        </View>
      </Page>
    </Document>
  )
}
