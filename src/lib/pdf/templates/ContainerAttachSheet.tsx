import { Document, Text, View, StyleSheet } from '@react-pdf/renderer'
import { DocPage } from '../components/DocPage'
import { FONT_SIZE, palette } from '../theme'
import { fmtWeightTotal } from '../format'
import type { BlSnapshot } from '../blSnapshot'
import { FitText } from '../components/FitText'
import { contentWidth } from '../components/Letterhead'

/**
 * BL container attach sheet, rebuilt from 02_BL_Container_Attach_Sheet_SAMPLE.
 *
 * The sample was saved out of another vendor's application and its markup is
 * not reusable (broken CSS comments, table hacks), so this is a native
 * rebuild of the layout rather than a port.
 *
 * Totals are summed from the rows, never typed -- the sample's own figures
 * (5 containers, 126,100.000 gross, 114,960.000 net, 100 packages) add up,
 * and a typed total that silently disagreed with its rows would be worse
 * than no sheet at all.
 */

const ROUTE: [string, string][] = [
  ['VESSEL', '17%'],
  ['VOYAGE', '10%'],
  ['POR', '17%'],
  ['POL', '17%'],
  ['POD', '22%'],
  ['FINAL DESTINATION', '17%'],
]

/** Rows that fit under the header on one sheet. */
const ROWS_PER_SHEET = 28

/** Inside width of the tables (22pt page margins, 0.5pt left border), so each cell's text wraps inside its own box. */
const TW = contentWidth(22) - 0.5

/**
 * The sheet as a standalone document, for downloading on its own.
 */
export function ContainerAttachSheet({ snapshot }: { snapshot: BlSnapshot }) {
  return (
    <Document title={(snapshot.blNumber || 'BL') + ' container sheet'}>
      <ContainerAttachPages snapshot={snapshot} />
    </Document>
  )
}

/**
 * The sheet's pages, without a Document around them, so the BL can include
 * them between its front sheet and the terms. The real BLs are one PDF:
 * front, container sheet, terms.
 */
export function ContainerAttachPages({ snapshot }: { snapshot: BlSnapshot }) {
  const scan = snapshot.printMode === 'Scan'
  const c = palette(scan)
  const rule = '0.5pt solid ' + c.rule
  const isDraft = snapshot.blType === 'Draft'

  const s = StyleSheet.create({
    band: {
      backgroundColor: c.bandBg,
      color: c.bandText,
      textAlign: 'center',
      paddingVertical: 5,
      fontSize: FONT_SIZE.heading,
      fontFamily: 'Helvetica-Bold',
    },
    blNo: { marginTop: 6, fontSize: FONT_SIZE.body, fontFamily: 'Helvetica-Bold' },
    strip: {
      marginTop: 4,
      marginBottom: 8,
      flexDirection: 'row',
      flexWrap: 'wrap',
      borderTop: rule,
      borderBottom: rule,
      paddingVertical: 4,
    },
    stripItem: { width: '33%', fontSize: FONT_SIZE.small, paddingVertical: 1 },
    stripLabel: { fontFamily: 'Helvetica-Bold' },

    table: { borderLeft: rule, borderTop: rule },
    row: { flexDirection: 'row' },
    th: {
      backgroundColor: c.bandBg,
      color: c.bandText,
      fontFamily: 'Helvetica-Bold',
      fontSize: FONT_SIZE.tiny,
      padding: 3,
      borderRight: rule,
      borderBottom: rule,
      textAlign: 'center',
    },
    td: {
      fontSize: FONT_SIZE.small,
      padding: 3,
      borderRight: rule,
      borderBottom: rule,
    },
    totalCell: {
      fontSize: FONT_SIZE.small,
      fontFamily: 'Helvetica-Bold',
      padding: 3,
      borderRight: rule,
      borderBottom: rule,
      backgroundColor: c.bandBg,
      color: c.bandText,
    },
    draft: {
      position: 'absolute',
      top: 2,
      right: 0,
      fontSize: FONT_SIZE.heading,
      fontFamily: 'Courier-BoldOblique',
      color: c.label,
    },
  })

  // Shared so header, body and totals line up.
  const W = {
    container: '18%',
    size: '9%',
    type: '9%',
    soc: '7%',
    seal: '15%',
    gross: '15%',
    net: '15%',
    pkgs: '12%',
  }

  const rows = snapshot.containers
  const sheets = Math.max(1, Math.ceil(rows.length / ROWS_PER_SHEET))
  const totals = rows.reduce(
    (a, r) => ({
      gross: a.gross + r.grossRaw,
      net: a.net + r.netRaw,
      pkgs: a.pkgs + r.packagesRaw,
    }),
    { gross: 0, net: 0, pkgs: 0 },
  )

  const Header = () => (
    <View style={s.row}>
      <FitText pw={TW} style={[s.th, { width: W.container }]}>CONTAINER</FitText>
      <FitText pw={TW} style={[s.th, { width: W.size }]}>SIZE</FitText>
      <FitText pw={TW} style={[s.th, { width: W.type }]}>TYPE</FitText>
      <FitText pw={TW} style={[s.th, { width: W.soc }]}>SOC</FitText>
      <FitText pw={TW} style={[s.th, { width: W.seal }]}>SEAL NO</FitText>
      <FitText pw={TW} style={[s.th, { width: W.gross }]}>GROSS WEIGHT</FitText>
      <FitText pw={TW} style={[s.th, { width: W.net }]}>NET WEIGHT</FitText>
      <FitText pw={TW} style={[s.th, { width: W.pkgs }]}>PACKAGES</FitText>
    </View>
  )

  return (
    <>
      {Array.from({ length: sheets }, (_, i) => {
        const slice = rows.slice(i * ROWS_PER_SHEET, (i + 1) * ROWS_PER_SHEET)
        const isLast = i === sheets - 1
        return (
          // The real sheet has no footer; BL NO. at the top identifies it.
          <DocPage key={i} scan={scan} padding={22} numbered={false}>
            {isDraft && <Text style={s.draft}>DRAFT</Text>}
            <Text style={s.band}>ATTACH CONTAINER SHEET</Text>
            <FitText bw={TW} style={s.blNo}>BL NO.: {snapshot.blNumber}</FitText>

            {/* The real sheet shows the route as a small table with a blue
                header row, values underneath. */}
            <View style={[s.table, { marginBottom: 8 }]}>
              <View style={s.row}>
                {ROUTE.map(([label, w]) => (
                  <FitText pw={TW} key={label} style={[s.th, { width: w }]}>
                    {label}
                  </FitText>
                ))}
              </View>
              <View style={s.row}>
                {[
                  snapshot.oceanVessel,
                  snapshot.voyageNo,
                  snapshot.portOfReceipt,
                  snapshot.portOfLoading,
                  snapshot.portOfDischarge,
                  snapshot.finalPortOfDelivery,
                ].map((v, k) => (
                  <FitText pw={TW} key={k} style={[s.td, { width: ROUTE[k][1], textAlign: 'center' }]}>
                    {v.toUpperCase()}
                  </FitText>
                ))}
              </View>
            </View>

            <View style={s.table}>
              {/* Header repeats on every sheet. */}
              <Header />

              {slice.map((r) => (
                <View style={s.row} key={r.containerNo}>
                  <FitText pw={TW} style={[s.td, { width: W.container }]}>{r.containerNo}</FitText>
                  <FitText pw={TW} style={[s.td, { width: W.size }]}>{r.size}</FitText>
                  <FitText pw={TW} style={[s.td, { width: W.type }]}>{r.type}</FitText>
                  <FitText pw={TW} style={[s.td, { width: W.soc, textAlign: 'center' }]}>{r.soc}</FitText>
                  <FitText pw={TW} style={[s.td, { width: W.seal }]}>{r.sealNo}</FitText>
                  <FitText pw={TW} style={[s.td, { width: W.gross, textAlign: 'right' }]}>{r.grossWeight}</FitText>
                  <FitText pw={TW} style={[s.td, { width: W.net, textAlign: 'right' }]}>{r.netWeight}</FitText>
                  <FitText pw={TW} style={[s.td, { width: W.pkgs, textAlign: 'right' }]}>{r.packages}</FitText>
                </View>
              ))}

              {/* Totals print once, on the final sheet, and cover every row
                  in the shipment -- not just the rows on this page. */}
              {isLast && (
                <View style={s.row}>
                  <FitText pw={TW} style={[s.totalCell, { width: W.container }]}>TOTAL NO OF CONTAINERS</FitText>
                  <FitText pw={TW}
                    style={[
                      s.totalCell,
                      { width: W.size, textAlign: 'center' },
                    ]}
                  >
                    {rows.length}
                  </FitText>
                  <FitText pw={TW}
                    style={[
                      s.totalCell,
                      { width: (parseFloat(W.type) + parseFloat(W.soc) + parseFloat(W.seal)).toFixed(0) + '%' },
                    ]}
                  >
                    GRAND TOTAL
                  </FitText>
                  <FitText pw={TW} style={[s.totalCell, { width: W.gross, textAlign: 'right' }]}>
                    {fmtWeightTotal(totals.gross)}
                  </FitText>
                  <FitText pw={TW} style={[s.totalCell, { width: W.net, textAlign: 'right' }]}>
                    {fmtWeightTotal(totals.net)}
                  </FitText>
                  <FitText pw={TW} style={[s.totalCell, { width: W.pkgs, textAlign: 'right' }]}>
                    {totals.pkgs || ''}
                  </FitText>
                </View>
              )}
            </View>
          </DocPage>
        )
      })}
    </>
  )
}
