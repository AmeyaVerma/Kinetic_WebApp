import { Document, Page, View, Text, Image, pdf } from '@react-pdf/renderer'
import type { Styles } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import type { Fonts } from './InvoiceDocument'
import { breakWider, fitSize, TNUM } from './fitText'

/**
 * RKS Payment Receipt (Ameya, 19 Dec 2026: "Make Receipt" for invoices that are paid for). Made only for a Tax Invoice whose
 * status is Paid, after the Paid option recorded the payment. Same look as the revised RKS formats (RksDocument): logo and
 * company header, a party box and a details box, then the payments received against the invoice (date, mode, UTR or
 * reference, cash received, TDS the customer deducted), the settlement summary (invoice total, received, TDS, balance) and
 * the amount received in words. No charge lines and no invoice terms: the receipt points to the Tax Invoice for those.
 */

export interface RksReceiptPayment { n: number; date: string; mode: string; reference: string; amount: number; tds: number }

export interface RksReceipt {
  title: string
  sub: string
  watermark: string | null
  company: { legalName: string; addressLines: string[]; gstin: string | null; pan: string | null; cin?: string | null; logoUrl: string | null }
  party: { name: string; address: string; gstin: string | null; state: string | null; stateCode: string | null }
  receiptNo: string
  receiptDate: string
  invoiceNo: string
  invoiceDate: string
  booking: string
  hbl: string
  currency: string
  invoiceTotal: number
  payments: RksReceiptPayment[]
  /** the amount received in bank / cash, in words */
  words: string
  /** one line under the payments, e.g. "We confirm receipt of ... against Tax Invoice ..." */
  confirm: string
  footLeft: string | null
  logoSize?: [number, number] | null
  /** sample renders only: a grey box where the logo prints */
  logoPlaceholder?: boolean
}

const C = { blue: '#0B45B5', ink: '#1E293B', muted: '#64748B', line: '#E2E8F0', box: '#D5DCE6', tint: '#EEF2F8', words: '#F1F5FB', chip: '#E0E8F6', faint: '#8A94A6', green: '#15803D', greenBg: '#DCFCE7' }
const PAGE_W = 595.28
const PAD_X = 36.8
const PAD_TOP = 21
const CW = PAGE_W - PAD_X * 2
const LH = 1.32
const PADH = 3.5

const inr = (n: number) => (Number.isFinite(n) ? n : 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const r2 = (v: number) => Math.round(v * 100) / 100

export function receiptTotals(d: RksReceipt) {
  const received = r2(d.payments.reduce((a, p) => a + p.amount, 0))
  const tds = r2(d.payments.reduce((a, p) => a + p.tds, 0))
  const settled = r2(received + tds)
  return { received, tds, settled, balance: r2(d.invoiceTotal - settled) }
}

export function RksReceiptDocument({ d, f }: { d: RksReceipt; f: Fonts }) {
  const w = (weight: 400 | 700 | 800) => (f.inter ? { fontFamily: 'Inter', fontWeight: weight } : { fontFamily: weight === 400 ? f.reg : f.bold })
  type St = Styles[string]
  const T = ({ style, bw, children }: { style: St; bw?: number; children?: ReactNode }) => (
    <Text hyphenationCallback={bw ? breakWider(bw, Number(style.fontSize ?? 8.4), 0, Number(style.fontWeight ?? 400) >= 700) : undefined} style={style}>{children}</Text>
  )
  const tn = f.inter ? TNUM : {}
  const fig = (text: string, width: number, size: number, style: St = {}, bold = false) => (
    <T style={{ ...style, ...tn, fontSize: fitSize(text, width, size, 0, bold, 4.5, 'inter', f.inter) }}>{text}</T>
  )
  const t = receiptTotals(d)
  const full = Math.abs(t.balance) < 0.01
  const hasTds = t.tds > 0
  const cur = d.currency
  const curTxt = d.currency === 'INR' ? 'INR' : d.currency

  const box = { borderWidth: 0.7, borderColor: C.box, borderRadius: 4, paddingTop: 6, paddingBottom: 6, paddingHorizontal: 8 }
  const lbl = (s: string) => <T style={{ ...w(700), fontSize: 6.6, letterSpacing: 1.3, color: C.muted, marginBottom: 2.5 }}>{s.toUpperCase()}</T>
  const pw = (CW - 9) / 2
  const kv = (k: string, v: string, kw: number, vw: number, bold = false) => (
    <View key={k} style={{ flexDirection: 'row', marginBottom: 0.6 }}>
      <T style={{ width: kw, ...w(400), fontSize: 8.4, lineHeight: LH, color: C.muted }}>{k}</T>
      <T bw={vw} style={{ flex: 1, ...w(bold ? 700 : 400), fontSize: 8.4, lineHeight: LH }}>{v}</T>
    </View>
  )
  const co = d.company

  const header = (
    <View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start' }}>
        <View style={{ width: d.logoSize ? d.logoSize[0] + 20 : 150, height: 46 }}>
          {co.logoUrl ? <Image src={co.logoUrl} style={{ width: d.logoSize ? d.logoSize[0] : 130, height: d.logoSize ? d.logoSize[1] : 46, marginLeft: 4, objectFit: 'contain', objectPosition: 'left top' }} />
            : d.logoPlaceholder ? (
              <View style={{ width: 130, height: 46, marginLeft: 4, borderWidth: 0.7, borderColor: C.box, borderStyle: 'dashed', borderRadius: 4, alignItems: 'center', justifyContent: 'center' }}>
                <T style={{ ...w(700), fontSize: 7, color: C.faint }}>RKS logo prints here</T>
              </View>
            ) : null}
        </View>
        <View style={{ alignItems: 'flex-end', paddingTop: 3, width: 300 }}>
          <T bw={300} style={{ ...w(800), fontSize: 19.5, color: C.blue, letterSpacing: 0.4, textAlign: 'right' }}>{d.title}</T>
          <T style={{ ...w(400), fontSize: 7.6, color: C.muted, marginTop: 4 }}>{d.sub}</T>
        </View>
      </View>
      <View style={{ marginTop: 5 }}>
        <T bw={CW} style={{ ...w(700), fontSize: 9.2, lineHeight: LH }}>{co.legalName}</T>
        {co.addressLines.map((s, i) => <T key={i} bw={CW} style={{ ...w(400), fontSize: 7.55, lineHeight: LH, color: C.muted, marginTop: i === 0 ? 2 : 0 }}>{s}</T>)}
        <T style={{ ...w(400), fontSize: 7.8, color: C.muted, marginTop: 2.5 }}>
          {co.gstin ? 'GSTIN ' : ''}{co.gstin ? <Text style={{ ...w(700), fontSize: 9, color: C.ink }}>{co.gstin}</Text> : null}{co.gstin && co.pan ? '   ·   ' : ''}{co.pan ? 'PAN ' : ''}{co.pan ? <Text style={{ ...w(700), fontSize: 9, color: C.ink }}>{co.pan}</Text> : null}{co.cin && (co.gstin || co.pan) ? '   ·   ' : ''}{co.cin ? 'CIN ' : ''}{co.cin ? <Text style={{ ...w(700), fontSize: 9, color: C.ink }}>{co.cin}</Text> : null}
        </T>
      </View>
      <View style={{ height: 1.2, backgroundColor: C.blue, marginTop: 7, marginBottom: 8 }} />
    </View>
  )

  const boxes = (
    <View style={{ flexDirection: 'row' }}>
      <View style={{ ...box, width: pw }}>
        {lbl('Received from')}
        <T bw={pw - 16} style={{ ...w(700), fontSize: 8.4, lineHeight: LH }}>{d.party.name}</T>
        {d.party.address ? <T bw={pw - 16} style={{ ...w(400), fontSize: 8.4, lineHeight: LH }}>{d.party.address}</T> : null}
        {d.party.gstin ? <T style={{ ...w(400), fontSize: 8.4, lineHeight: LH }}><Text style={{ color: C.muted }}>GSTIN </Text>{d.party.gstin}</T> : null}
        {d.party.state ? <T bw={pw - 16} style={{ ...w(400), fontSize: 8.4, lineHeight: LH }}><Text style={{ color: C.muted }}>State </Text>{d.party.state}{d.party.stateCode ? ` (${d.party.stateCode})` : ''}</T> : null}
      </View>
      <View style={{ ...box, width: pw, marginLeft: 9 }}>
        {lbl('Receipt details')}
        {kv('Receipt no.', d.receiptNo, 78, pw - 16 - 78, true)}
        {kv('Receipt date', d.receiptDate, 78, pw - 16 - 78)}
        {kv('Against invoice', `${d.invoiceNo} (Tax Invoice)`, 78, pw - 16 - 78)}
        {kv('Invoice date', d.invoiceDate, 78, pw - 16 - 78)}
        {d.booking ? kv('Booking', d.booking, 78, pw - 16 - 78) : null}
        {d.hbl ? kv('HBL No.', d.hbl, 78, pw - 16 - 78) : null}
      </View>
    </View>
  )

  // the amount band: what came in, and whether the invoice is settled
  const band = (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: C.tint, borderRadius: 4, paddingVertical: 9, paddingHorizontal: 12, marginTop: 9 }}>
      <View>
        <T style={{ ...w(700), fontSize: 6.6, letterSpacing: 1.3, color: C.muted }}>AMOUNT RECEIVED</T>
        {fig(`${cur} ${inr(t.received)}`, 260, 20, { ...w(800), color: C.blue, marginTop: 2 }, true)}
        {hasTds ? <T style={{ ...w(400), fontSize: 7.6, color: C.muted, marginTop: 1 }}>{`plus TDS deducted by the customer ${cur} ${inr(t.tds)}`}</T> : null}
      </View>
      <View style={{ backgroundColor: full ? C.greenBg : '#FEF3C7', borderRadius: 10, paddingVertical: 4, paddingHorizontal: 10 }}>
        <T style={{ ...w(800), fontSize: 9, letterSpacing: 0.8, color: full ? C.green : '#B45309' }}>{full ? 'PAID IN FULL' : 'PART PAYMENT'}</T>
      </View>
    </View>
  )

  const cols: { key: string; label: string; w: number; right: boolean }[] = [
    { key: 'n', label: '#', w: 17, right: false },
    { key: 'date', label: 'Date received', w: 66, right: false },
    { key: 'mode', label: 'Mode', w: 76, right: false },
    { key: 'ref', label: 'UTR / reference', w: 0, right: false },
    { key: 'amount', label: `Amount received (${curTxt})`, w: 86, right: true },
    { key: 'tds', label: `TDS deducted (${curTxt})`, w: 74, right: true },
    { key: 'settled', label: `Total settled (${curTxt})`, w: 82, right: true },
  ]
  cols[3].w = CW - cols.reduce((a, c) => a + c.w, 0)
  const cellText = (k: string, p: RksReceiptPayment) =>
    k === 'n' ? String(p.n) : k === 'date' ? p.date : k === 'mode' ? p.mode : k === 'ref' ? (p.reference || '-') : k === 'amount' ? inr(p.amount) : k === 'tds' ? (p.tds ? inr(p.tds) : '-') : inr(r2(p.amount + p.tds))
  const table = (
    <View style={{ marginTop: 9 }}>
      <View style={{ flexDirection: 'row', backgroundColor: C.blue, paddingVertical: 4.5, alignItems: 'flex-end' }}>
        {cols.map((c) => (
          <View key={c.key} style={{ width: c.w, paddingHorizontal: PADH }}>
            <T style={{ ...w(700), fontSize: 7, lineHeight: 1.2, color: '#FFFFFF', textAlign: c.right ? 'right' : 'left' }}>{c.label}</T>
          </View>
        ))}
      </View>
      {d.payments.map((p) => (
        <View key={p.n} wrap={false} style={{ flexDirection: 'row', borderBottomWidth: 0.6, borderBottomColor: C.line, paddingVertical: 4 }}>
          {cols.map((c) => {
            const s = cellText(c.key, p)
            const base = { ...w(400), fontSize: 8, lineHeight: LH, textAlign: c.right ? ('right' as const) : ('left' as const) }
            return <View key={c.key} style={{ width: c.w, paddingHorizontal: PADH }}>{c.right ? fig(s, c.w - PADH * 2, 8, base) : <T bw={c.w - PADH * 2} style={base}>{s}</T>}</View>
          })}
        </View>
      ))}
    </View>
  )

  const lw = CW * 0.52
  const sumRows: [string, string, boolean][] = [
    [`Tax Invoice ${d.invoiceNo} total`, inr(d.invoiceTotal), false],
    ['Received', inr(t.received), false],
    ...(hasTds ? [['TDS deducted by the customer', inr(t.tds), false] as [string, string, boolean]] : []),
    ['Total settled', inr(t.settled), true],
  ]
  const bottom = (
    <View wrap={false} style={{ flexDirection: 'row', marginTop: 9 }}>
      <View style={{ width: lw }}>
        <View style={{ backgroundColor: C.words, borderRadius: 3, paddingVertical: 5, paddingHorizontal: 7 }}>
          <T bw={lw - 14} style={{ ...w(400), fontSize: 8.4, lineHeight: LH }}><Text style={w(700)}>Amount received in words: </Text>{d.words}</T>
        </View>
        <T bw={lw} style={{ ...w(400), fontSize: 7.8, lineHeight: LH, color: C.muted, marginTop: 6 }}>{d.confirm}</T>
      </View>
      <View style={{ flex: 1, marginLeft: 12, paddingRight: PADH }}>
        {sumRows.map(([k, v, b]) => (
          <View key={k} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3.1, borderBottomWidth: 0.6, borderBottomColor: C.line }}>
            <T bw={150} style={{ ...w(b ? 700 : 400), fontSize: 8.4 }}>{k}</T>
            {fig(v, 100, 8.4, w(700), true)}
          </View>
        ))}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: 6, paddingBottom: 5 }}>
          <T style={{ ...w(800), fontSize: 11.4, color: full ? C.green : C.blue }}>{`Balance due (${curTxt})`}</T>
          {fig(inr(Math.max(0, t.balance)), 120, 11.4, { ...w(800), color: full ? C.green : C.blue }, true)}
        </View>
      </View>
    </View>
  )

  const foot = (
    <View wrap={false} style={{ paddingBottom: 15 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
        <View style={{ width: 200, alignItems: 'center' }}>
          <T style={{ ...w(700), fontSize: 7.6, color: C.ink }}>For {titleCase(co.legalName)}</T>
          <View style={{ height: 34 }} />
          <View style={{ width: 160, borderTopWidth: 0.6, borderTopColor: C.box, paddingTop: 3, alignItems: 'center' }}>
            <T style={{ ...w(400), fontSize: 7.2, color: C.muted }}>Authorised signatory</T>
          </View>
        </View>
      </View>
      <View style={{ borderTopWidth: 0.6, borderTopColor: C.line, marginTop: 10, paddingTop: 5, flexDirection: 'row', justifyContent: 'space-between' }}>
        <T bw={300} style={{ ...w(700), fontSize: 6.8, color: C.faint }}>{d.footLeft ?? ''}</T>
        <T style={{ ...w(700), fontSize: 6.8, color: C.faint, textAlign: 'right' }}>{`Receipt ${d.receiptNo}`}</T>
      </View>
    </View>
  )

  return (
    <Document title={`${d.title} ${d.receiptNo}`}>
      <Page size="A4" style={{ ...w(400), color: C.ink, fontSize: 8.4, paddingTop: PAD_TOP, paddingHorizontal: PAD_X, paddingBottom: 0, flexDirection: 'column' }}>
        {d.watermark ? (
          <View fixed style={{ position: 'absolute', left: 0, top: 330, width: PAGE_W, alignItems: 'center' }}>
            <Text style={{ ...w(800), fontSize: 96, color: C.blue, opacity: 0.045, transform: 'rotate(-32deg)', letterSpacing: 4 }}>{d.watermark}</Text>
          </View>
        ) : null}
        {header}
        {boxes}
        {band}
        {table}
        {bottom}
        <View style={{ height: 22 }} />
        {foot}
      </Page>
    </Document>
  )
}

export const rksReceiptBlob = (d: RksReceipt, f: Fonts): Promise<Blob> => pdf(<RksReceiptDocument d={d} f={f} />).toBlob()

const KEEP = new Set(['PVT', 'LTD', 'LLP'])
function titleCase(s: string) {
  return s.split(/\s+/).map((wd) => (wd.length <= 3 && !KEEP.has(wd.replace(/[.,]/g, '')) && wd !== 'AND' && wd !== 'OF' ? wd : wd.charAt(0) + wd.slice(1).toLowerCase())).join(' ')
}
