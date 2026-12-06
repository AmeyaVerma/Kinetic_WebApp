import { Document, Page, View, Text, Image } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import { money } from '../../invoiceCalc'
import { C, forCompany, type Fonts } from './InvoiceDocument'
import type { NoteSnapshot } from '../noteSnapshot'

/**
 * Credit Note and Debit Note PDFs (F2), laid out like the Siddharth samples and built from the same colours, fonts and
 * footer as the invoice. Two copies: Original for recipient and Duplicate for accounts. The invoice PDF is not touched.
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

function Copy({ s, f, copy }: { s: NoteSnapshot; f: Fonts; copy: string }) {
  const w = (weight: 400 | 700 | 800) => (f.inter ? { fontFamily: 'Inter', fontWeight: weight } : { fontFamily: weight === 400 ? f.reg : f.bold })
  const cn = s.kind === 'Credit Note'
  const usd = s.currency !== 'INR'
  const igst = s.taxType === 'IGST'
  const split = s.taxType === 'CGST_SGST'
  const cur = s.currency
  const co = s.company
  const box = (x: number, y: number, wd: number, h: number) => <View style={{ ...at(x, y, wd, h), borderWidth: 0.75, borderColor: C.border, borderRadius: 5 }} />
  const label = (t: string, x: number, y: number) => <Text style={{ ...at(x, y), ...w(700), fontSize: 7.4, color: C.label, letterSpacing: 0.8 }}>{t}</Text>
  const row = (k: string, v: string, x: number, y: number, vx: number, vw = 175, bold = false) => (
    <>
      <Text style={{ ...at(x, y), ...w(400), fontSize: 8.4, color: C.label }}>{k}</Text>
      <Text style={{ ...at(vx, y, vw), ...w(bold ? 700 : 400), fontSize: 8.4, color: C.ink }}>{v}</Text>
    </>
  )

  type Col = { key: string; label: string; w: number; right: boolean }
  const cols: Col[] = [
    { key: 'n', label: '#', w: 20, right: false }, { key: 'name', label: 'Description', w: 140, right: false }, { key: 'sac', label: 'SAC', w: 40, right: false },
    { key: 'qty', label: 'Qty', w: 34, right: true }, { key: 'uom', label: 'UOM', w: 28, right: false }, { key: 'rate', label: `Rate (${cur})`, w: 54, right: true },
    { key: 'taxable', label: cn ? 'Credited' : 'Amount', w: 60, right: true },
  ]
  if (!usd) cols.push({ key: 'gst', label: 'GST %', w: 32, right: true }, { key: 'tax', label: 'Tax', w: 50, right: true })
  if (!usd) cols.push({ key: 'amount', label: 'Amount', w: 60, right: true })
  const used = cols.reduce((a, c) => a + c.w, 0)
  cols[1].w += 522 - used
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
      case 'amount': return money(l.amount)
      default: return ''
    }
  }
  const party = cn ? 'CREDIT TO' : 'DEBIT TO'
  const taxRows: [string, number][] = [[cn ? 'Credited value' : 'Debited value', s.totals.taxable], ...(igst ? [[cn ? 'IGST reversed' : 'IGST', s.totals.igst] as [string, number]] : []), ...(split ? ([[cn ? 'CGST reversed' : 'CGST', s.totals.cgst], [cn ? 'SGST reversed' : 'SGST', s.totals.sgst]] as [string, number][]) : []), ['Round-off', s.totals.roundOff]]
  const terms = termsFor(s)

  return (
    <Page size={[595.92, 842.88]} style={{ ...w(400), color: C.ink, fontSize: 8.4 }}>
      {co.logoUrl ? <Image src={co.logoUrl} style={{ ...at(38.6, 30, 153, 56), objectFit: 'contain', objectPosition: 'left top' }} /> : null}
      <Text style={{ ...at(258.4, 32, 300), ...w(700), fontSize: 19, color: C.blue, textAlign: 'right', letterSpacing: 0.8 }}>{s.title}</Text>
      <Text style={{ ...at(258.4, 57, 300), ...w(400), fontSize: 8.4, color: C.body, textAlign: 'right' }}>{copy}</Text>
      <Text style={{ ...at(36.8, 92), ...w(700), fontSize: 9.6 }}>{co.legalName}</Text>
      {co.addressLines.slice(0, 2).map((ln, i) => <Text key={i} style={{ ...at(36.8, 104 + i * 10.5, 300), ...w(400), fontSize: 8, color: C.body }}>{ln}</Text>)}
      <Text style={{ ...at(36.8, 126), ...w(400), fontSize: 8, color: C.body }}>{co.gstin ? `GSTIN ${co.gstin}` : ''}{co.pan ? `  ·  PAN ${co.pan}` : ''}{s.cin ? `  ·  CIN ${s.cin}` : ''}</Text>
      <View style={{ ...at(36.7, 141, 522, 1.5), backgroundColor: C.blue }} />

      {box(37.1, 149, 256.5, 76)}
      {label(party, 44.3, 155)}
      <Text style={{ ...at(44.3, 166, 242), ...w(700), fontSize: 8.6 }}>{s.billTo.name}</Text>
      <Text style={{ ...at(44.3, 177, 242), ...w(400), fontSize: 8.2 }}>{s.billTo.address}</Text>
      <Text style={{ ...at(44.3, 210, 242), ...w(400), fontSize: 8.2 }}>
        {s.billTo.gstin ? `GSTIN ${s.billTo.gstin}` : ''}{s.billTo.gstin && s.billTo.state ? '  ·  ' : ''}{s.billTo.state ? (usd ? `Country ${s.billTo.state}` : `State ${s.billTo.state}${s.billTo.stateCode ? ` (${s.billTo.stateCode})` : ''}`) : ''}
      </Text>
      {box(301.9, 149, 256.5, 76)}
      {label(`${s.title} DETAILS`, 309, 155)}
      {row('Note no.', s.details.number, 308.9, 166, 385, 170, true)}
      {row('Date', s.details.date, 308.9, 177, 385)}
      {row('Against invoice', `${s.details.against ?? ''}${s.againstDate ? ` · ${s.againstDate}` : ''}`, 308.9, 188, 385, 170)}
      {row('Booking', s.details.booking, 308.9, 199, 385)}
      {usd ? row('Reference rate', s.exchangeRate ? `1 ${cur} = ${s.exchangeRate} INR` : `${cur}`, 308.9, 210, 385) : row('Place of supply', s.details.placeOfSupply, 308.9, 210, 385, 170)}

      <View style={{ ...at(37.1, 232, 521.2, 20), backgroundColor: C.words, borderRadius: 5, paddingTop: 5.5, paddingLeft: 7 }}>
        <Text style={{ ...w(400), fontSize: 8.4 }}><Text style={w(700)}>Reason: </Text>{s.reason || '—'}</Text>
      </View>
      {box(37.1, 258, 521.2, 48)}
      {label('SHIPMENT', 44.3, 263)}
      {row('Mode', s.shipment.mode, 44.3, 274, 95.8, 170)}
      {row('Origin', s.shipment.origin, 44.3, 285, 95.8, 170)}
      {row('Containers', s.shipment.containers, 44.3, 296 - 0.5, 95.8, 170)}
      {row('BL / AWB', s.shipment.blAwb, 291.3, 274, 362.8, 190)}
      {row('Destination', s.shipment.destination, 291.3, 285, 362.8, 190)}
      {row('Vessel / voyage', s.shipment.vesselVoyage, 291.3, 295.5, 362.8, 190)}

      <View style={{ ...at(36.7, 314, 522) }}>
        <View style={{ flexDirection: 'row', height: 18, backgroundColor: C.blue, alignItems: 'center' }}>
          {cols.map((c) => <Text key={c.key} style={{ width: c.w, paddingHorizontal: 4, ...w(700), fontSize: 7.4, color: '#FFFFFF', textAlign: c.right ? 'right' : 'left' }}>{c.label}</Text>)}
        </View>
        {s.lines.map((l) => (
          <View key={l.n} wrap={false} style={{ flexDirection: 'row', minHeight: 19, borderBottomWidth: 0.7, borderBottomColor: C.row, paddingTop: 3.5, paddingBottom: 3 }}>
            {cols.map((c) => (
              <View key={c.key} style={{ width: c.w, paddingHorizontal: 4 }}>
                <Text style={{ ...w(400), fontSize: 8.4, textAlign: c.right ? 'right' : 'left' }}>{c.key === 'name' ? l.name : cell(c.key, l)}</Text>
                {c.key === 'name' && l.narration ? <Text style={{ ...w(400), fontSize: 7.4, color: C.label }}>{l.narration}</Text> : null}
              </View>
            ))}
          </View>
        ))}
        <Text style={{ ...w(700), fontSize: 8.4, color: cn ? C.blue : C.ink, marginTop: 6 }}>{cn ? 'Credit note: reduces the amount the customer owes us.' : 'Debit note: adds to the amount the customer owes us.'}</Text>
        {usd && s.lut ? <Text style={{ ...w(400), fontSize: 8, color: C.body, marginTop: 3 }}>Zero-rated supply under LUT {s.lut}</Text> : null}

        <View wrap={false} style={{ flexDirection: 'row', marginTop: 8 }}>
          <View style={{ width: 285 }}>
            {!usd && s.summary.length > 0 && (
              <View>
                <View style={{ flexDirection: 'row', height: 15, backgroundColor: C.sumFill, alignItems: 'center' }}>
                  <Text style={{ width: 60, paddingHorizontal: 4, ...w(700), fontSize: 7.6 }}>GST rate</Text>
                  <Text style={{ flex: 1, ...w(700), fontSize: 7.6, textAlign: 'right' }}>Taxable value</Text>
                  {igst && <Text style={{ width: 90, paddingHorizontal: 4, ...w(700), fontSize: 7.6, textAlign: 'right' }}>IGST</Text>}
                  {split && <><Text style={{ width: 55, ...w(700), fontSize: 7.6, textAlign: 'right' }}>CGST</Text><Text style={{ width: 55, paddingHorizontal: 4, ...w(700), fontSize: 7.6, textAlign: 'right' }}>SGST</Text></>}
                </View>
                {s.summary.map((r) => (
                  <View key={r.rate} style={{ flexDirection: 'row', height: 15, alignItems: 'center', borderBottomWidth: 0.7, borderBottomColor: C.row }}>
                    <Text style={{ width: 60, paddingHorizontal: 4, ...w(400), fontSize: 7.6 }}>{r.rate}%</Text>
                    <Text style={{ flex: 1, ...w(400), fontSize: 7.6, textAlign: 'right' }}>{money(r.taxable)}</Text>
                    {igst && <Text style={{ width: 90, paddingHorizontal: 4, ...w(400), fontSize: 7.6, textAlign: 'right' }}>{money(r.igst)}</Text>}
                    {split && <><Text style={{ width: 55, ...w(400), fontSize: 7.6, textAlign: 'right' }}>{money(r.cgst)}</Text><Text style={{ width: 55, paddingHorizontal: 4, ...w(400), fontSize: 7.6, textAlign: 'right' }}>{money(r.sgst)}</Text></>}
                  </View>
                ))}
              </View>
            )}
            <View style={{ marginTop: 7, minHeight: 30, backgroundColor: C.words, borderRadius: 5, padding: 6 }}>
              <Text style={{ ...w(400), fontSize: 8.4, lineHeight: 1.3 }}><Text style={w(700)}>Amount in words: </Text>{s.words}</Text>
            </View>
            {(!usd || !cn) && (usd ? s.usdBank !== null : true) && (
              <View style={{ marginTop: 7, height: 72, borderWidth: 0.75, borderColor: C.border, borderRadius: 5 }}>
                <Text style={{ position: 'absolute', left: 7.2, top: 4, ...w(700), fontSize: 7.4, color: C.label, letterSpacing: 0.8 }}>{usd ? 'BANK DETAILS (USD)' : 'BANK DETAILS'}</Text>
                {(usd && s.usdBank
                  ? [['Beneficiary', co.bank.beneficiary], ['Bank', s.usdBank.bank], ['Account no.', s.usdBank.account], ['SWIFT', s.usdBank.swift]]
                  : [['Beneficiary', co.bank.beneficiary], ['Bank', co.bank.bank], ['Account no.', co.bank.account], ['IFSC / RTGS', co.bank.ifsc]]
                ).map(([k, v], i) => (
                  <View key={k} style={{ position: 'absolute', left: 7.2, top: 15.6 + i * 12, flexDirection: 'row' }}>
                    <Text style={{ width: 57.4, ...w(400), fontSize: 8.4, color: C.label }}>{k}</Text>
                    <Text style={{ width: 215, ...w(700), fontSize: 8.4 }}>{v}</Text>
                  </View>
                ))}
              </View>
            )}
          </View>
          <View style={{ width: 228, marginLeft: 9 }}>
            {taxRows.map(([k, v]) => (
              <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', height: 16.5, alignItems: 'center', borderBottomWidth: 0.7, borderBottomColor: C.row }}>
                <Text style={{ ...w(400), fontSize: 8.4 }}>{k}</Text>
                <Text style={{ ...w(700), fontSize: 8.4 }}>{money(v)}</Text>
              </View>
            ))}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: 4.5 }}>
              <Text style={{ ...w(800), fontSize: 11.5, color: C.blue }}>Total ({cur})</Text>
              <Text style={{ ...w(800), fontSize: 11.5, color: C.blue }}>{money(s.totals.grand)}</Text>
            </View>
          </View>
        </View>
      </View>

      <Text style={{ ...at(36.8, 672), ...w(700), fontSize: 7.6, color: C.label }}>Terms and conditions</Text>
      <View style={{ ...at(36.8, 684, 522) }}>
        {terms.map((t, i) => (
          <View key={i} style={{ flexDirection: 'row', marginBottom: 1.4 }}>
            <Text style={{ width: 9, ...w(400), fontSize: 7.4, color: C.label }}>{i + 1}.</Text>
            <Text style={{ flex: 1, ...w(400), fontSize: 7.4, color: C.label, lineHeight: 1.25 }}>{t}</Text>
          </View>
        ))}
      </View>
      <View style={{ ...at(36.7, 795.7, 522, 0.7), backgroundColor: C.border }} />
      <Text style={{ ...at(258.4, 801, 300), ...w(700), fontSize: 7.6, color: C.label, textAlign: 'right' }}>{forCompany(co.legalName)}</Text>
    </Page>
  )
}

export function NoteDocument({ s, f }: { s: NoteSnapshot; f: Fonts }): ReactNode {
  return (
    <Document title={`${s.title} ${s.details.number}`}>
      <Copy s={s} f={f} copy="Original for recipient" />
      <Copy s={s} f={f} copy="Duplicate for accounts" />
    </Document>
  )
}
