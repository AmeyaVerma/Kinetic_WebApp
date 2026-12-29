import { downloadBlob, safeSheetNames } from './xlsxBook'
import { logExport } from './exportLog'
import type { FileSheet } from './rksSoa'

/** Writes the SOA sheets as a real Excel file: heading lines, a dark header row, figures as numbers with two decimals, totals in bold, one page wide on paper. */
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const col = (i: number) => { let n = i + 1, s = ''; while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26) } return s }
// 0 text, 1 figure, 2 header, 3 header right, 4 total text, 5 total figure, 6 title, 7 quiet line
const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts><fonts count="5"><font><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font><font><b/><sz val="10"/><name val="Calibri"/></font><font><b/><sz val="14"/><color rgb="FF12305F"/><name val="Calibri"/></font><font><sz val="10"/><color rgb="FF5D6B82"/><name val="Calibri"/></font></fonts><fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF12305F"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FFEEF3FB"/></patternFill></fill></fills><borders count="2"><border/><border><left style="thin"><color rgb="FFC9D3E3"/></left><right style="thin"><color rgb="FFC9D3E3"/></right><top style="thin"><color rgb="FFC9D3E3"/></top><bottom style="thin"><color rgb="FFC9D3E3"/></bottom></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="8"><xf fontId="0" borderId="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="164" fontId="0" borderId="1" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf><xf fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center" wrapText="1"/></xf><xf fontId="2" fillId="3" borderId="1" applyFont="1" applyFill="1" applyBorder="1"/><xf numFmtId="164" fontId="2" fillId="3" borderId="1" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right"/></xf><xf fontId="3" applyFont="1"/><xf fontId="4" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`

export async function soaWorkbook(title: string, under: string[], sheets: FileSheet[]): Promise<Blob> {
  const { default: JSZip } = await import('jszip')
  const zip = new JSZip(), names = safeSheetNames(sheets.map((s) => s.name))
  const cell = (r: number, c: number, v: string | number | null, s: number) => {
    const at = `r="${col(c)}${r}" s="${s}"`
    return v === null || v === '' ? `<c ${at}/>` : typeof v === 'number' ? `<c ${at}><v>${v}</v></c>` : `<c ${at} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`
  }
  zip.file('[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`)
  zip.file('_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`)
  zip.file('xl/workbook.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`)
  zip.file('xl/_rels/workbook.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`)
  zip.file('xl/styles.xml', STYLES)
  sheets.forEach((s, i) => {
    let r = 1
    const out: string[] = [`<row r="${r}" ht="22" customHeight="1">${cell(r++, 0, title, 6)}</row>`]
    for (const u of under) out.push(`<row r="${r}">${cell(r++, 0, u, 7)}</row>`)
    r++
    const head = r
    out.push(`<row r="${r}" ht="28" customHeight="1">${s.cols.map((c, j) => cell(r, j, c.label, c.num ? 3 : 2)).join('')}</row>`); r++
    for (const row of s.rows) { out.push(`<row r="${r}">${s.cols.map((c, j) => cell(r, j, row[j] ?? null, c.num ? 1 : 0)).join('')}</row>`); r++ }
    if (s.total) { const t = s.total; out.push(`<row r="${r}">${s.cols.map((c, j) => cell(r, j, t[j] ?? null, c.num ? 5 : 4)).join('')}</row>`); r++ }
    if (s.foot?.length) {
      r++
      const last = s.cols.length - 1
      s.foot.forEach(([k, v], n) => { const b = n === s.foot!.length - 1; out.push(`<row r="${r}">${cell(r, last - 1, k, b ? 4 : 0)}${cell(r, last, v, b ? 5 : 1)}</row>`); r++ })
    }
    zip.file(`xl/worksheets/sheet${i + 1}.xml`, `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane ySplit="${head}" topLeftCell="A${head + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${s.cols.map((c, j) => `<col min="${j + 1}" max="${j + 1}" width="${s.foot?.length && j === s.cols.length - 2 ? Math.max(c.w, 22) : c.w}" customWidth="1"/>`).join('')}</cols><sheetData>${out.join('')}</sheetData><pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/></worksheet>`)
  })
  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' })
}

export async function saveSoaExcel(file: string, title: string, under: string[], sheets: FileSheet[]) {
  const blob = await soaWorkbook(title, under, sheets)
  logExport('xlsx', file, sheets[0]?.rows.length ?? 0)
  downloadBlob(blob, `${file.replace(/[\\/:*?"<>|]+/g, ' ')}.xlsx`)
}

type SoaPaper = { title: string; sub: string; refs: [string, string][]; sheets: FileSheet[]; draft: boolean; foot: string; currency?: string }
/** The same tables as a PDF. */
export async function soaPdfBlob(doc: SoaPaper): Promise<Blob> {
  const [{ pdf: render }, { createElement }, { RksSoaDocument }, { loadInvoiceFonts }, { paperCompany }] = await Promise.all([
    import('@react-pdf/renderer'), import('react'), import('./pdf/templates/RksSoaDocument'), import('./pdf/templates/InvoiceDocument'), import('./agentPapers')])
  const [f, co] = await Promise.all([loadInvoiceFonts(), paperCompany()])
  return render(createElement(RksSoaDocument, { f, logo: co.logoUrl, company: co.block, ...doc }) as never).toBlob()
}
/** And opened in a new tab. */
export async function openSoaPdf(file: string, doc: SoaPaper) {
  const blob = await soaPdfBlob(doc)
  logExport('pdf', file)
  window.open(URL.createObjectURL(blob), '_blank')
}

export async function openRebateInvoicePdf(inv: import('./rksSoa').RebateInvoice, monthName: string, /** the line under the title, for a debit note that is not the month's own (SQL 4043) */ sub?: string) {
  const [{ pdf: render }, { createElement }, { RebateInvoiceDocument }, { loadInvoiceFonts }, { issuerCompany, bankLines }, { loadCompany }] = await Promise.all([
    import('@react-pdf/renderer'), import('react'), import('./pdf/templates/RksSoaDocument'), import('./pdf/templates/InvoiceDocument'), import('./agentPapers'), import('./ffDocs')])
  // the note keeps the issuer it was raised with: without one it is this company's, as before (SQL 3542)
  const [f, co] = await Promise.all([loadInvoiceFonts(), inv.issuer ? issuerCompany(inv.issuer) : loadCompany()])
  const blob = await render(createElement(RebateInvoiceDocument, { f, logo: co.logoUrl, company: co.block, inv, monthName, sub, ...(inv.issuer ? { bank: bankLines(inv.issuer) } : {}) }) as never).toBlob()
  logExport('pdf', `Debit note ${inv.invoice_no}`)
  window.open(URL.createObjectURL(blob), '_blank')
}
