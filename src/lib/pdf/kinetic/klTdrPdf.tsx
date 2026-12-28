import { Document, Page, pdf } from '@react-pdf/renderer'
import { supabase } from '../../supabaseClient'
import { blCount, many, sailed, tdrTable, type TdrCall } from '../../../pages/kinetic/klTdr'
import { loadInvoiceFonts, type Fonts } from '../templates/InvoiceDocument'
import { Ctx, ddmmyyyy, HELV, KlFooter, KlGrid, KlLetterhead, KlSection, KlSignOff, KlTable, KlTitle, LayCtx, PAGE_STYLE, withHeadings, type KlCompany, type TableLayout } from './klKit'

/**
 * The TDR as a paper, in the style of our other NVOCC papers. The whole layout is in this one file: the owner sends a sample later.
 * Vessel, voyage, ports, sailed date and agent on top; one line per BL with its containers per type; the total under it.
 */
function TdrPaper({ c, co, f, lay }: { c: TdrCall; co: KlCompany; f: Fonts; lay: TableLayout }) {
  const t = tdrTable(c.bls), words = t.types.length === 1 && t.types[0] === 'Containers', day = ddmmyyyy(sailed(c)), no = [c.vessel, c.voyage].filter(Boolean).join(' ')
  const typeW = words ? 0.28 : Math.min(0.12, 0.36 / t.types.length), rest = 1 - 0.06 - 0.1 - typeW * t.types.length
  return (
    <Document title={`TDR ${no}`} author={co.legalName}>
      <Ctx.Provider value={{ f, dn: 0 }}><LayCtx.Provider value={lay}>
        <Page size="A4" style={PAGE_STYLE(f, 0)}>
          <KlLetterhead co={co} />
          <KlTitle title="TERMINAL DEPARTURE REPORT" sub={`${c.pol ?? ''} to ${c.pod ?? ''}`} refs={[['Vessel', c.vessel ?? ''], ['Voyage', c.voyage ?? ''], ['Sailed', day]]} />
          <KlGrid cols={2} cells={[{ k: 'Vessel and voyage', v: no }, { k: 'Sailed on', v: day }, { k: 'Port of loading', v: c.pol ?? '' }, { k: 'Port of discharge', v: c.pod ?? '' }, { k: 'Agent at the port of discharge', v: c.agent ?? '', span: 2 }]} />
          <KlSection title="BLs and containers">
            <KlTable id="bls" cols={[{ label: 'No.', w: 0.06 }, { label: 'BL no.', w: rest / 2 }, { label: 'Booking', w: rest / 2 }, ...t.types.map((x) => ({ label: x, w: typeW, right: !words })), { label: 'Total', w: 0.1, right: true }]}
              rows={t.rows.map((r, i) => [String(i + 1), r.bl, r.ref, ...r.cells, String(r.total)])} total={[`Total: ${many(blCount(c), 'BL')}`, '', '', ...t.totals, String(t.boxes)]} />
          </KlSection>
          <KlSignOff legalName={co.legalName} signed={false} />
          <KlFooter left={co.legalName} docNo={`TDR ${no}`} />
        </Page>
      </LayCtx.Provider></Ctx.Provider>
    </Document>
  )
}

export async function company(): Promise<KlCompany> {
  const { COMPANY_PUBLIC_COLS } = await import('../../identity')
  const { data, error } = await supabase.from('company_settings').select(COMPANY_PUBLIC_COLS).limit(1).maybeSingle()
  const c = data as unknown as Record<string, string | null> | null
  if (error || !c) throw new Error('The company details could not be read just now. Try again.')
  const logoSrc = c.logo_path ? (await supabase.storage.from('company-assets').createSignedUrl(c.logo_path, 600)).data?.signedUrl : null
  return { legalName: c.legal_name ?? '', address: c.corporate_address ?? '', tel: c.tel ?? '', email: c.email ?? '', website: c.website ?? '', gstin: c.gstin, pan: c.pan, cin: c.cin, logoSrc }
}
export async function tdrBlob(c: TdrCall): Promise<Blob> {
  const [f, co] = await Promise.all([loadInvoiceFonts().catch(() => HELV), company()])
  return withHeadings((lay) => pdf(<TdrPaper c={c} co={co} f={f} lay={lay} />).toBlob())
}
