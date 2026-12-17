import { Document, Page, View, Text, Image } from '@react-pdf/renderer'
import type { Styles } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import { money } from '../../invoiceCalc'
import { C, forCompany, type Fonts } from './InvoiceDocument'
import type { NoteSnapshot } from '../noteSnapshot'
import { breakWider, fitSize, measure, sizeColumns, textWidth, TNUM } from './fitText'

/**
 * Credit Note and Debit Note PDFs (F2), laid out like the Siddharth samples and built from the same colours, fonts and
 * footer as the invoice. Two copies: Original for recipient and Duplicate for accounts. Each block flows from the one
 * above it, like the invoice, so long text wraps inside its box instead of printing over the next one.
 */
const at = (x: number, y: number, w?: number, h?: number) => ({ position: 'absolute' as const, left: x, top: y, ...(w !== undefined ? { width: w } : {}), ...(h !== undefined ? { height: h } : {}) })

const termsFor = (s: NoteSnapshot): string[] => {
  const common = [`GSTIN ${s.company.gstin ?? ''} · PAN ${s.company.pan ?? ''}${s.cin ? ` · CIN ${s.cin}` : ''}.`, 'Subject to Mumbai jurisdiction.', 'This is a computer-generated document and needs no signature.']
  if (s.kind === 'Credit Note') return common
  return [
    'Payment is due immediately, or as agreed in writing.',
    `Pay by DD, PO, cheque or TT in favour of ${s.company.legalName}. A dishonoured cheque must be repaid with the bank charges.`,
    'Interest at 18% a year is charged on any amount left unpaid.',
    'Damage coverage for boxes destuffed at the dock is optional and charged only when agreed.',
    ...common,
  ]
}

function Copy({ s, f, copy, tightTerms }: { s: NoteSnapshot; f: Fonts; copy: string; tightTerms: boolean }) {
  const w = (weight: 400 | 700 | 800) => (f.inter ? { fontFamily: 'Inter', fontWeight: weight } : { fontFamily: weight === 400 ? f.reg : f.bold })
  const cn = s.kind === 'Credit Note'
  const usd = s.currency !== 'INR'
  const igst = s.taxType === 'IGST'
  const split = s.taxType === 'CGST_SGST'
  const cur = s.currency
  const co = s.company
  // Like the invoice: every block flows from the one above it, so long text wraps inside its box and the box grows.
  // `bw` is the width a text has; a single word wider than that is broken inside it, other words are never broken.
  type St = Styles[string]
  const isBold = (st: St) => Number(st.fontWeight ?? 400) >= 700 || String(st.fontFamily ?? '').includes('Bold')
  const T = ({ style, bw, children }: { style: St; bw?: number; children?: ReactNode }) => (
    <Text hyphenationCallback={bw ? breakWider(bw, Number(style.fontSize ?? 8.4), Number(style.letterSpacing ?? 0), isBold(style)) : undefined} style={style}>{children}</Text>
  )
  const boxStyle = { borderWidth: 0.75, borderColor: C.border, borderRadius: 5 }
  const label = (t: string) => <T bw={240} style={{ ...w(700), fontSize: 7.4, lineHeight: 1.21, color: C.label, letterSpacing: 0.8, marginBottom: 2 }}>{t}</T>
  const row = (k: string, v: string, kw: number, vw: number, bold = false) => (
    <View style={{ flexDirection: 'row', marginBottom: 0.8 }}>
      <T bw={kw - 3} style={{ width: kw, paddingRight: 3, ...w(400), fontSize: 8.4, lineHeight: 1.21, color: C.label }}>{k}</T>
      <T bw={vw} style={{ flex: 1, ...w(bold ? 700 : 400), fontSize: 8.4, lineHeight: 1.21, color: C.ink }}>{v}</T>
    </View>
  )
  // amounts and codes: tabular figures (every digit the same width), so the amounts in a column line up digit for digit
  const fig = (text: string, width: number, size: number, style: St = {}, ls = 0, bold = false) => {
    const fs = fitSize(text, width, size, ls, bold, 4.5, 'inter', f.inter)
    const tooWide = measure(text, fs, ls, bold, 'inter', f.inter) > width
    return <T bw={tooWide ? width : undefined} style={{ ...style, ...(f.inter ? TNUM : {}), fontSize: fs, letterSpacing: ls }}>{text}</T>
  }

  type Col = { key: string; label: string; w: number; right: boolean }
  const cols: Col[] = [
    { key: 'n', label: '#', w: 20, right: false }, { key: 'name', label: 'Description', w: 140, right: false }, { key: 'sac', label: 'SAC', w: 40, right: false },
    { key: 'qty', label: 'Qty', w: 34, right: true }, { key: 'uom', label: 'UOM', w: 28, right: false }, { key: 'rate', label: `Rate (${cur})`, w: 54, right: true },
    { key: 'taxable', label: cn ? 'Credited' : 'Amount', w: 60, right: true },
  ]
  // each tax has its own % column and its own amount column, both headed (CGST + SGST, or IGST)
  if (!usd && split) cols.push({ key: 'cgstp', label: 'CGST %', w: 30, right: true }, { key: 'cgst', label: 'CGST Amount', w: 44, right: true }, { key: 'sgstp', label: 'SGST %', w: 30, right: true }, { key: 'sgst', label: 'SGST Amount', w: 44, right: true })
  else if (!usd) cols.push({ key: 'gst', label: igst ? 'IGST %' : 'GST %', w: 32, right: true }, { key: 'tax', label: igst ? 'IGST Amount' : 'Tax', w: 50, right: true })
  if (!usd) cols.push({ key: 'amount', label: 'Total', w: 60, right: true })
  const cell = (k: string, l: NoteSnapshot['lines'][number]) => {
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
  sizeColumns(cols, (c) => Math.max(...c.label.split(' ').map((wd) => textWidth(wd, 7.4, 0, true)), ...s.lines.map((l) => Math.max(textWidth(cell(c.key, l), 8.4, 0), measure(cell(c.key, l), 8.4, 0, false, 'inter', f.inter)))))

  const party = cn ? 'CREDIT TO' : 'DEBIT TO'
  const taxRows: [string, number][] = [[cn ? 'Credited value' : 'Debited value', s.totals.taxable], ...(igst ? [[cn ? 'IGST reversed' : 'IGST', s.totals.igst] as [string, number]] : []), ...(split ? ([[cn ? 'CGST reversed' : 'CGST', s.totals.cgst], [cn ? 'SGST reversed' : 'SGST', s.totals.sgst]] as [string, number][]) : []), ['Round-off', s.totals.roundOff]]
  const terms = termsFor(s)

  // GSTIN and state (or country) share a line when they fit on it, else each takes its own line
  const gstPart = s.billTo.gstin ? `GSTIN ${s.billTo.gstin}` : ''
  const statePart = s.billTo.state ? (usd ? `Country ${s.billTo.state}` : `State ${s.billTo.state}${s.billTo.stateCode ? ` (${s.billTo.stateCode})` : ''}`) : ''
  const taxLines = gstPart && statePart && textWidth(`${gstPart}  ·  ${statePart}`, 8.2) > 242 ? [gstPart, statePart] : [[gstPart, statePart].filter(Boolean).join('  ·  ')].filter(Boolean)
  const termsH = 12 + terms.reduce((h, t) => h + Math.max(1, Math.ceil(textWidth(t, 7.4) / 513)) * 7.4 * 1.25 + 1.4, 0)
  const termsPad = tightTerms ? 0 : Math.max(0, 786.88 - 672 - termsH)

  return (
    <Page size={[595.92, 842.88]} style={{ ...w(400), color: C.ink, fontSize: 8.4, paddingTop: 30, paddingLeft: 36.7, paddingRight: 37.2, paddingBottom: 56 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', minHeight: 62 }}>
        <View style={{ width: 153 }}>
          {co.logoUrl ? <Image src={co.logoUrl} style={{ width: 153, height: 56, marginLeft: 1.9, objectFit: 'contain', objectPosition: 'left top' }} /> : null}
        </View>
        <View style={{ width: 300, alignItems: 'flex-end', paddingTop: 2 }}>
          <T bw={300} style={{ ...w(700), fontSize: 19, lineHeight: 1.21, color: C.blue, textAlign: 'right', letterSpacing: 0.8 }}>{s.title}</T>
          <T bw={300} style={{ ...w(400), fontSize: 8.4, lineHeight: 1.21, color: C.body, textAlign: 'right', marginTop: 2 }}>{copy}</T>
        </View>
      </View>
      <View style={{ paddingLeft: 0.1 }}>
        <T bw={522} style={{ ...w(700), fontSize: 9.6, lineHeight: 1.21, marginBottom: 0.4 }}>{co.legalName}</T>
        {co.addressLines.slice(0, 2).map((ln, i) => <T key={i} bw={522} style={{ ...w(400), fontSize: 8, lineHeight: 1.21, color: C.body, marginBottom: 0.8 }}>{ln}</T>)}
        <T bw={522} style={{ ...w(400), fontSize: 8, lineHeight: 1.21, color: C.body }}>{co.gstin ? `GSTIN ${co.gstin}` : ''}{co.pan ? `  ·  PAN ${co.pan}` : ''}{s.cin ? `  ·  CIN ${s.cin}` : ''}</T>
      </View>
      <View style={{ height: 1.5, marginTop: 4.5, backgroundColor: C.blue }} />

      <View style={{ flexDirection: 'row', marginTop: 6.5, marginLeft: 0.4 }}>
        <View style={{ ...boxStyle, width: 256.5, minHeight: 76, paddingTop: 5.2, paddingLeft: 7.2, paddingRight: 7.3, paddingBottom: 5 }}>
          {label(party)}
          <T bw={242} style={{ ...w(700), fontSize: 8.6, lineHeight: 1.21 }}>{s.billTo.name}</T>
          <T bw={242} style={{ ...w(400), fontSize: 8.2, lineHeight: 1.21, marginTop: 0.6 }}>{s.billTo.address}</T>
          {taxLines.map((t, i) => <T key={i} bw={242} style={{ ...w(400), fontSize: 8.2, lineHeight: 1.21, marginTop: i === 0 ? 2.2 : 0.6 }}>{t}</T>)}
        </View>
        <View style={{ ...boxStyle, width: 256.5, minHeight: 76, marginLeft: 8.3, paddingTop: 5.2, paddingLeft: 7, paddingRight: 3.4, paddingBottom: 5 }}>
          {label(`${s.title} DETAILS`)}
          {row('Note no.', s.details.number, 76.1, 168, true)}
          {row('Date', s.details.date, 76.1, 168)}
          {row('Against invoice', `${s.details.against ?? ''}${s.againstDate ? ` · ${s.againstDate}` : ''}`, 76.1, 168)}
          {row('Booking', s.details.booking, 76.1, 168)}
          {usd ? row('Reference rate', s.exchangeRate ? `1 ${cur} = ${s.exchangeRate} INR` : `${cur}`, 76.1, 168) : row('Place of supply', s.details.placeOfSupply, 76.1, 168)}
        </View>
      </View>

      <View style={{ marginTop: 7, marginLeft: 0.4, width: 521.2, minHeight: 20, backgroundColor: C.words, borderRadius: 5, paddingTop: 5.5, paddingLeft: 7, paddingRight: 7, paddingBottom: 4 }}>
        <T bw={507} style={{ ...w(400), fontSize: 8.4, lineHeight: 1.21 }}><Text style={w(700)}>Reason: </Text>{s.reason || '—'}</T>
      </View>
      <View style={{ ...boxStyle, marginTop: 6, marginLeft: 0.4, width: 521.2, minHeight: 48, paddingTop: 4.3, paddingLeft: 7.2, paddingRight: 7.2, paddingBottom: 3 }}>
        {label('SHIPMENT')}
        {([['Mode', s.shipment.mode, 'BL / AWB', s.shipment.blAwb], ['Origin', s.shipment.origin, 'Destination', s.shipment.destination], ['Containers', s.shipment.containers, 'Vessel / voyage', s.shipment.vesselVoyage]] as const).map(([lk, lv, rk, rv]) => (
          <View key={lk} style={{ flexDirection: 'row' }}>
            <View style={{ width: 247, paddingRight: 25.5 }}>{row(lk, lv, 51.5, 170)}</View>
            <View style={{ flex: 1 }}>{row(rk, rv, 71.5, 186.5)}</View>
          </View>
        ))}
      </View>

      <View style={{ marginTop: 7.3 }}>
        <View fixed style={{ flexDirection: 'row', minHeight: 18, backgroundColor: C.blue, alignItems: 'center' }}>
          {cols.map((c) => <T key={c.key} bw={c.w - 8} style={{ width: c.w, paddingHorizontal: 4, ...w(700), fontSize: fitSize(c.label, c.w - 8, 7.4, 0, true, 6.4), color: '#FFFFFF', textAlign: c.right ? 'right' : 'left' }}>{c.label}</T>)}
        </View>
        {s.lines.map((l) => (
          <View key={l.n} wrap={false} style={{ flexDirection: 'row', minHeight: 19, borderBottomWidth: 0.7, borderBottomColor: C.row, paddingTop: 3.5, paddingBottom: 3 }}>
            {cols.map((c) => (
              <View key={c.key} style={{ width: c.w, paddingHorizontal: 4 }}>
                {c.key === 'name'
                  ? <T bw={c.w - 8} style={{ ...w(400), fontSize: 8.4 }}>{l.name}</T>
                  : fig(cell(c.key, l), c.w - 8, 8.4, { ...w(400), textAlign: c.right ? 'right' : 'left' })}
                {c.key === 'name' && l.narration ? <T bw={c.w - 8} style={{ ...w(400), fontSize: 7.4, color: C.label }}>{l.narration}</T> : null}
              </View>
            ))}
          </View>
        ))}
        <T bw={522} style={{ ...w(700), fontSize: 8.4, color: cn ? C.blue : C.ink, marginTop: 6 }}>{cn ? 'Credit note: reduces the amount the customer owes us.' : 'Debit note: adds to the amount the customer owes us.'}</T>
        {usd && s.lut ? <T bw={522} style={{ ...w(400), fontSize: 8, color: C.body, marginTop: 3 }}>Zero-rated supply under LUT {s.lut}</T> : null}
      </View>

      <View wrap={false} style={{ flexDirection: 'row', marginTop: 8 }}>
        <View style={{ width: 285 }}>
          {!usd && s.summary.length > 0 && (
            <View>
              <View style={{ flexDirection: 'row', minHeight: 15, backgroundColor: C.sumFill, alignItems: 'center' }}>
                <T style={{ width: 60, paddingHorizontal: 4, ...w(700), fontSize: 7.6 }}>GST rate</T>
                <T style={{ flex: 1, ...w(700), fontSize: 7.6, textAlign: 'right' }}>Taxable value</T>
                {igst && <T style={{ width: 90, paddingHorizontal: 4, ...w(700), fontSize: 7.6, textAlign: 'right' }}>IGST</T>}
                {split && <><T style={{ width: 55, ...w(700), fontSize: 7.6, textAlign: 'right' }}>CGST</T><T style={{ width: 55, paddingHorizontal: 4, ...w(700), fontSize: 7.6, textAlign: 'right' }}>SGST</T></>}
              </View>
              {s.summary.map((r) => {
                const taxableW = 285 - 60 - (igst ? 90 : 0) - (split ? 110 : 0)
                return (
                  <View key={r.rate} style={{ flexDirection: 'row', minHeight: 15, alignItems: 'center', borderBottomWidth: 0.7, borderBottomColor: C.row }}>
                    <View style={{ width: 60, paddingHorizontal: 4 }}>{fig(`${r.rate}%`, 52, 7.6, w(400))}</View>
                    <View style={{ flex: 1 }}>{fig(money(r.taxable), taxableW, 7.6, { ...w(400), textAlign: 'right' })}</View>
                    {igst && <View style={{ width: 90, paddingHorizontal: 4 }}>{fig(money(r.igst), 82, 7.6, { ...w(400), textAlign: 'right' })}</View>}
                    {split && <><View style={{ width: 55, paddingLeft: 4 }}>{fig(money(r.cgst), 51, 7.6, { ...w(400), textAlign: 'right' })}</View><View style={{ width: 55, paddingHorizontal: 4 }}>{fig(money(r.sgst), 47, 7.6, { ...w(400), textAlign: 'right' })}</View></>}
                  </View>
                )
              })}
            </View>
          )}
          <View style={{ marginTop: 7, minHeight: 30, backgroundColor: C.words, borderRadius: 5, padding: 6 }}>
            <T bw={273} style={{ ...w(400), fontSize: 8.4, lineHeight: 1.3 }}><Text style={w(700)}>Amount in words: </Text>{s.words}</T>
          </View>
          {(!usd || !cn) && (usd ? s.usdBank !== null : true) && (
            <View style={{ ...boxStyle, marginTop: 7, minHeight: 72, paddingTop: 4, paddingLeft: 7.2, paddingRight: 6, paddingBottom: 4 }}>
              <T style={{ ...w(700), fontSize: 7.4, lineHeight: 1.21, color: C.label, letterSpacing: 0.8, marginBottom: 2.6 }}>{usd ? 'BANK DETAILS (USD)' : 'BANK DETAILS'}</T>
              {(usd && s.usdBank
                ? [['Beneficiary', co.bank.beneficiary], ['Bank', s.usdBank.bank], ['Account no.', s.usdBank.account], ['SWIFT', s.usdBank.swift]]
                : [['Beneficiary', co.bank.beneficiary], ['Bank', co.bank.bank], ['Account no.', co.bank.account], ['IFSC / RTGS', co.bank.ifsc]]
              ).map(([k, v]) => (
                <View key={k} style={{ flexDirection: 'row', marginBottom: 1.8 }}>
                  <T style={{ width: 57.4, ...w(400), fontSize: 8.4, lineHeight: 1.21, color: C.label }}>{k}</T>
                  <T bw={212} style={{ flex: 1, ...w(700), fontSize: 8.4, lineHeight: 1.21 }}>{v}</T>
                </View>
              ))}
            </View>
          )}
        </View>
        <View style={{ width: 228, marginLeft: 9, paddingRight: 4 }}>
          {taxRows.map(([k, v]) => (
            <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', minHeight: 16.5, alignItems: 'center', borderBottomWidth: 0.7, borderBottomColor: C.row }}>
              <T style={{ ...w(400), fontSize: 8.4 }}>{k}</T>
              {fig(money(v), 130, 8.4, w(700), 0, true)}
            </View>
          ))}
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4.5 }}>
            <T style={{ ...w(800), fontSize: 11.5, color: C.blue }}>Total ({cur})</T>
            {fig(money(s.totals.grand), 150, 11.5, { ...w(800), color: C.blue }, 0, true)}
          </View>
        </View>
      </View>

      {/* Terms at y 672 when the page has room, else straight after the totals (on a new page if they do not fit) */}
      <View style={{ flexGrow: 1, minHeight: 10 }} />
      <View wrap={false} style={{ paddingLeft: 0.1, paddingBottom: termsPad }}>
        <T style={{ ...w(700), fontSize: 7.6, lineHeight: 1.21, color: C.label, marginBottom: 2.8 }}>Terms and conditions</T>
        {terms.map((t, i) => (
          <View key={i} style={{ flexDirection: 'row', marginBottom: 1.4 }}>
            <Text style={{ width: 9, ...w(400), fontSize: 7.4, color: C.label }}>{i + 1}.</Text>
            <T bw={513} style={{ flex: 1, ...w(400), fontSize: 7.4, color: C.label, lineHeight: 1.25 }}>{t}</T>
          </View>
        ))}
      </View>
      <View fixed style={{ ...at(36.7, 795.7, 522, 0.7), backgroundColor: C.border }} />
      <View fixed style={{ ...at(36.8, 801, 522), flexDirection: 'row' }}>
        <View style={{ flex: 1 }} />
        {/* page numbers only when this copy runs to more than one page; each copy counts its own pages */}
        <Text style={{ width: 60, ...w(400), fontSize: 7.6, color: C.label, textAlign: 'center' }} render={({ subPageNumber, subPageTotalPages }) => (subPageTotalPages > 1 ? `Page ${subPageNumber} of ${subPageTotalPages}` : '')} />
        <View style={{ flex: 1, paddingLeft: 8 }}>
          <T bw={223} style={{ ...w(700), fontSize: 7.6, color: C.label, textAlign: 'right' }}>{forCompany(co.legalName)}</T>
        </View>
      </View>
    </Page>
  )
}

/** `tightTerms`: as on the invoice, the terms sit straight above the footer instead of being lifted to y 672. */
export function NoteDocument({ s, f, tightTerms = false }: { s: NoteSnapshot; f: Fonts; tightTerms?: boolean }): ReactNode {
  return (
    <Document title={`${s.title} ${s.details.number}`}>
      <Copy s={s} f={f} copy="Original for recipient" tightTerms={tightTerms} />
      <Copy s={s} f={f} copy="Duplicate for accounts" tightTerms={tightTerms} />
    </Document>
  )
}
