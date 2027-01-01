import { Document, Image, Link, Page, Text, View } from '@react-pdf/renderer'
import type { Styles } from '@react-pdf/renderer'
import type { ReactNode } from 'react'
import { C, forCompany, type Fonts } from './InvoiceDocument'
import { breakWider, fitSize, measure } from './fitText'
import type { FcPayload } from './RksDocuments'

/**
 * The freight certificate of RKS and Kinetic on the invoice's format (siddharth, 30 Dec 2026): the page, header, boxes, table, words and footer
 * have the sizes and colours of InvoiceDocument. The wording is that of the certificate approved on 28 Nov 2026. Nothing stands at a fixed height:
 * a long value wraps in its own box, and many containers or lines run onto further pages, where the footer repeats.
 */
type St = Styles[string]
const dash = (v: string | undefined | null) => (v && v.trim() ? v.trim() : '-')

/** The spot for the signature and stamp is a link to this address; the server puts the picture there and takes the link out (functions/sign-document/certificate.ts). */
export const SIGN_SPOT = 'https://sign.invalid/certificate'

/** `sign`: 'spot' on the certificate that is issued, 'say' in the preview, where the picture is not shown (it never goes to a browser).
 *  `plain`: RKS (siddharth, 1 Jan 2027): the sign and stamp stand at the foot of the page, right above "For RKS ...", with no issued-by, signatory or verify line. */
export function FreightCertDocument({ p, f, logo, sign, plain }: { p: FcPayload; f: Fonts; logo: string | null; sign?: 'spot' | 'say'; plain?: boolean }) {
  const c = p.company
  const w = (weight: 400 | 700 | 800) => (f.inter ? { fontFamily: 'Inter', fontWeight: weight } : { fontFamily: weight === 400 ? f.reg : f.bold })
  const isBold = (st: St) => Number(st.fontWeight ?? 400) >= 700 || String(st.fontFamily ?? '').includes('Bold')
  const T = ({ style, bw, children }: { style: St; bw?: number; children?: ReactNode }) => (
    <Text hyphenationCallback={bw ? breakWider(bw, Number(style.fontSize ?? 8.6), Number(style.letterSpacing ?? 0), isBold(style)) : undefined} style={style}>{children}</Text>
  )
  const box = { borderWidth: 0.75, borderColor: C.border, borderRadius: 5, paddingTop: 5.4, paddingHorizontal: 7.2, paddingBottom: 5 }
  const label = (t: string) => <T style={{ ...w(700), fontSize: 7.4, lineHeight: 1.21, color: C.label, letterSpacing: 0.8, marginBottom: 3 }}>{t}</T>
  const row = (k: string, v: string, kw: number, vw: number, bold = false) => (
    <View style={{ flexDirection: 'row', marginBottom: 1.6 }}>
      <T bw={kw - 3} style={{ width: kw, paddingRight: 3, ...w(400), fontSize: 8.6, lineHeight: 1.21, color: C.label }}>{k}</T>
      <T bw={vw} style={{ flex: 1, ...w(bold ? 700 : 400), fontSize: 8.6, lineHeight: 1.21, color: C.ink }}>{v}</T>
    </View>
  )
  /** A figure on one line that shrinks to its width. */
  const fig = (t: string, width: number, size: number, style: St, bold = false) => {
    const fs = fitSize(t, width, size, 0, bold)
    return <T bw={measure(t, fs, 0, bold) > width ? width : undefined} style={{ ...style, fontSize: fs }}>{t}</T>
  }
  const party = (head: string, name: string, address: string) => (
    <View style={{ ...box, width: 256.5, minHeight: 46 }}>
      {label(head)}
      <T bw={241} style={{ ...w(700), fontSize: 8.6, lineHeight: 1.21 }}>{dash(name)}</T>
      {address.trim() ? <T bw={241} style={{ ...w(400), fontSize: 8.6, lineHeight: 1.21, marginTop: 1.6 }}>{address.trim()}</T> : null}
    </View>
  )
  const cols = [
    { k: '#', w: 21, right: false }, { k: 'Description', w: 246, right: false }, { k: 'Basis', w: 125, right: false }, { k: `Rate per container (${p.currency})`, w: 130, right: true },
  ]
  const boxes: { no: string; size: string }[][] = []
  for (let i = 0; i < p.containers.length; i += 4) boxes.push(p.containers.slice(i, i + 4))
  const ids = [c.gstin && ['GSTIN ', c.gstin], c.pan && ['PAN ', c.pan], c.cin && ['CIN ', c.cin]].filter(Boolean) as [string, string][]
  const contact = [c.tel, c.email, c.website].filter(Boolean).join('  ·  ')
  return (
    <Document title={`Freight Certificate ${p.number}`} author={c.legalName}>
      <Page size={[595.92, 842.88]} style={{ ...w(400), color: C.ink, fontSize: 8.6, paddingTop: 34.5, paddingLeft: 36.7, paddingRight: 37.2, paddingBottom: 56 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', minHeight: 65.5 }}>
          <View style={{ width: 153 }}>{logo ? <Image src={logo} style={{ width: 153, height: 60, marginLeft: 1.9, objectFit: 'contain', objectPosition: 'left top' }} /> : null}</View>
          <View style={{ width: 340, alignItems: 'flex-end', paddingTop: 0.5 }}>
            <T bw={340} style={{ ...w(700), fontSize: 19, lineHeight: 1.21, color: C.blue, textAlign: 'right', letterSpacing: 0.8 }}>FREIGHT CERTIFICATE</T>
            <T style={{ ...w(400), fontSize: 8.6, lineHeight: 1.21, color: C.body, textAlign: 'right', marginTop: 2 }}>{p.revision_label}</T>
          </View>
        </View>
        <T bw={522} style={{ ...w(700), fontSize: 9.6, lineHeight: 1.21, marginBottom: 1.4 }}>{c.legalName}</T>
        <T bw={522} style={{ ...w(400), fontSize: 8.2, lineHeight: 1.21, color: C.body, marginBottom: 1.1 }}>{c.addressLine}</T>
        {contact ? <T bw={522} style={{ ...w(400), fontSize: 8.2, lineHeight: 1.21, color: C.body, marginBottom: 1.1 }}>{contact}</T> : null}
        <T bw={522} style={{ ...w(400), fontSize: 8.2, color: C.body }}>
          {ids.map(([k, v], i) => <Text key={k}>{i ? '  ·  ' : ''}{k}{i ? v : <Text style={{ ...w(700), fontSize: 9.6, color: C.ink }}>{v}</Text>}</Text>)}
        </T>
        <View style={{ height: 1.5, marginTop: 7, backgroundColor: C.blue }} />

        <View style={{ flexDirection: 'row', marginTop: 7.9, marginLeft: 0.4 }}>
          {party('SHIPPER', p.shipper_name, p.shipper_address)}
          <View style={{ width: 8.3 }} />
          {party('CONSIGNEE', p.consignee_name, p.consignee_address)}
        </View>

        <View style={{ flexDirection: 'row', marginTop: 8.3, marginLeft: 0.4 }}>
          <View style={{ ...box, width: 256.5 }}>
            {label('CERTIFICATE DETAILS')}
            {row('Certificate no.', p.number, 69.9, 171, true)}
            {row('Date of issue', p.issue_date, 69.9, 171)}
            {row('Booking', p.job_no, 69.9, 171)}
            {row('BL no.', dash(p.bl_no), 69.9, 171, true)}
            {row('BL date', p.bl_date.trim() ? `${p.bl_date} (shipped on board)` : '-', 69.9, 171)}
          </View>
          <View style={{ ...box, width: 256.5, marginLeft: 8.3 }}>
            {label('SHIPMENT')}
            {row('Origin', dash(p.pol), 71.5, 169)}
            {row('Destination', dash(p.pod), 71.5, 169)}
            {row('Vessel / voyage', dash(p.vessel_voyage), 71.5, 169)}
            {row('Goods', dash(p.goods), 71.5, 169)}
            {row('Freight terms', dash(p.terms), 71.5, 169)}
          </View>
        </View>

        <View style={{ ...box, marginTop: 8.3, marginLeft: 0.4, width: 521.2 }}>
          {label(`CONTAINERS (${p.containers_heading})`)}
          {boxes.map((r, i) => (
            <View key={i} wrap={false} style={{ flexDirection: 'row', marginBottom: 1.6 }}>
              {[0, 1, 2, 3].map((n) => <View key={n} style={{ width: 126.6, paddingRight: 6 }}>{r[n] ? fig(r[n].no, 120, 8.6, { ...w(400), lineHeight: 1.21 }) : null}</View>)}
            </View>
          ))}
        </View>

        <View style={{ marginTop: 7.8 }}>
          <View wrap={false}>
            <View style={{ flexDirection: 'row', minHeight: 18, backgroundColor: C.blue, alignItems: 'center' }}>
              {cols.map((x) => <T key={x.k} bw={x.w - 8} style={{ width: x.w, paddingHorizontal: 4, ...w(700), fontSize: 7.4, color: '#FFFFFF', textAlign: x.right ? 'right' : 'left' }}>{x.k}</T>)}
            </View>
          </View>
          {p.freight.map((l, i) => (
            <View key={i} wrap={false} style={{ flexDirection: 'row', minHeight: 19.5, borderBottomWidth: 0.7, borderBottomColor: C.row, paddingTop: 3.8, paddingBottom: 3 }}>
              {[String(i + 1), l.description, l.basis, l.rate].map((v, n) => (
                <View key={n} style={{ width: cols[n].w, paddingHorizontal: 4 }}>
                  {n === 1 || n === 2 ? <T bw={cols[n].w - 8} style={{ ...w(400), fontSize: 8.6 }}>{v}</T> : fig(v, cols[n].w - 8, 8.6, { ...w(400), textAlign: cols[n].right ? 'right' : 'left' })}
                </View>
              ))}
            </View>
          ))}
        </View>

        {p.words ? (
          <View wrap={false} style={{ marginTop: 8.2, width: 522, backgroundColor: C.words, borderRadius: 5, paddingTop: 5.5, paddingHorizontal: 7, paddingBottom: 5 }}>
            <T bw={508} style={{ ...w(400), fontSize: 8.6, lineHeight: 1.34 }}><Text style={w(700)}>In words: </Text>{p.words}</T>
          </View>
        ) : null}

        <View wrap={false} style={{ ...box, marginTop: 10, marginLeft: 0.4, width: 521.2 }}>
          {label('CERTIFICATION')}
          <T bw={506} style={{ ...w(400), fontSize: 8.6, lineHeight: 1.4 }}>We certify that the ocean freight per container stated above was charged for the carriage of the above containers under the bill of lading stated, and that these details are true and correct as per our records. This certificate is issued at the request of the consignee for customs clearance and documentary purposes only, and carries no other liability.</T>
          <T bw={506} style={{ ...w(400), fontSize: 7.6, lineHeight: 1.28, color: C.label, marginTop: 3 }}>Freight only. Excludes origin and destination local charges, insurance and duties.</T>
        </View>
        {plain && sign ? (
          <View wrap={false} style={{ marginTop: 'auto', paddingTop: 9, alignItems: 'flex-end', paddingRight: 16 }}>
            {sign === 'spot' ? <Link src={SIGN_SPOT} style={{ width: 85, height: 85 }}><View style={{ width: 85, height: 85 }} /></Link>
              : <View style={{ width: 85, height: 85, borderWidth: 0.75, borderStyle: 'dashed', borderColor: C.border, borderRadius: 42.5, justifyContent: 'center' }}><T style={{ ...w(400), fontSize: 7.4, color: C.label, textAlign: 'center' }}>Sign and stamp go{'\n'}on when issued</T></View>}
          </View>
        ) : (
        <View wrap={false} style={{ marginTop: 9, paddingLeft: 0.4, flexDirection: 'row', justifyContent: 'space-between' }}>
          <T bw={300} style={{ width: 300, ...w(400), fontSize: 7.6, lineHeight: 1.28, color: C.label }}>Issued by {p.issued_by}, {p.issued_at}.{sign ? '' : ' Computer-generated certificate, no signature required.'}</T>
          {sign ? (
            <View style={{ width: 200, alignItems: 'center' }}>
              <T bw={200} style={{ ...w(700), fontSize: 8.6, lineHeight: 1.21, textAlign: 'center' }}>{forCompany(c.legalName)}</T>
              {sign === 'spot' ? <Link src={SIGN_SPOT} style={{ width: 104, height: 104, marginVertical: 3 }}><View style={{ width: 104, height: 104 }} /></Link>
                : <View style={{ width: 104, height: 104, marginVertical: 3, borderWidth: 0.75, borderStyle: 'dashed', borderColor: C.border, borderRadius: 52, justifyContent: 'center' }}><T style={{ ...w(400), fontSize: 7.4, color: C.label, textAlign: 'center' }}>Sign and stamp go{'\n'}on when issued</T></View>}
              <T style={{ ...w(400), fontSize: 8.6, lineHeight: 1.21, color: C.label }}>Authorised signatory</T>
            </View>
          ) : null}
        </View>
        )}

        <View fixed style={{ position: 'absolute', left: 36.7, top: 795.7, width: 522, height: 0.7, backgroundColor: C.border }} />
        <View fixed style={{ position: 'absolute', left: 36.8, top: 801, width: 522, flexDirection: 'row' }}>
          <View style={{ flex: 1, paddingRight: 8 }}>{c.email && !(plain && sign) ? <T bw={219} style={{ ...w(400), fontSize: 7.6, color: C.label }}>To verify, write to {c.email}</T> : null}</View>
          <Text style={{ width: 60, ...w(400), fontSize: 7.6, color: C.label, textAlign: 'center' }} render={({ pageNumber, totalPages }) => (totalPages > 1 ? `Page ${pageNumber} of ${totalPages}` : '')} />
          <View style={{ flex: 1, paddingLeft: 8 }}><T bw={223} style={{ ...w(700), fontSize: 7.6, color: C.label, textAlign: 'right' }}>{forCompany(c.legalName)}</T></View>
        </View>
      </Page>
    </Document>
  )
}
