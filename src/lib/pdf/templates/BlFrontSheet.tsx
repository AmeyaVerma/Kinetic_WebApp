import { Document, Image, Page, Text, View, StyleSheet } from '@react-pdf/renderer'
import { isMonochromeBl } from '../colourMode'
import { DocPage } from '../components/DocPage'
import { A4, FONT_SIZE, palette } from '../theme'
import { BL_STRINGS as S, BL_TYPE_LABEL, numberOfOriginals, printsBackside } from '../strings/bl'
import type { BlSnapshot } from '../blSnapshot'
import { paginateBlCargo, type BlCargoPage } from '../paginateBl'
import { ContainerAttachPages } from './ContainerAttachSheet'
import { FitText } from '../components/FitText'
import { contentWidth } from '../components/Letterhead'
import { KlBlDocument, klFrontSheetCount } from './KlBlDocument'

/** Front sheets of any BL: the pages the signature and stamps go on. */
export function blFrontSheetCount(snapshot: BlSnapshot): number {
  return snapshot.kl ? klFrontSheetCount(snapshot) : paginateBlCargo(snapshot).totalFrontSheets
}

/** Inner width of the BL frame: the page's 18pt margins and the frame's 0.7pt border on each side. */
const BL_FRAME_W = contentWidth(18) - 1.4

/**
 * The Kinetic Line Multi-Modal Transport Document front sheet, matching
 * 01_BL_Blank_format.pdf.
 *
 * The blank was supplied as US Letter; this renders A4, so the grid is
 * proportional rather than copied at absolute offsets -- dropping a Letter
 * layout onto A4 unchanged loses ~18mm at the foot, which is exactly where
 * the signature block sits.
 *
 * Reads only from the snapshot (see blSnapshot.ts). Nothing here reaches into
 * the booking or the store, which is what lets an issued BL reprint
 * identically a year later.
 */
export function BlFrontSheet({
  snapshot,
  page,
}: {
  snapshot: BlSnapshot
  /**
   * The slice of cargo this sheet carries. Omitted for a single-sheet BL,
   * where the whole cargo block prints as-is.
   */
  page?: BlCargoPage
}) {
  const scan = isMonochromeBl(snapshot.blType, snapshot.printMode)
  const c = palette(scan)
  const rule = '0.7pt solid ' + c.rule

  const s = StyleSheet.create({
    titleRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 3 },
    // Balances the label so the title stays optically centred.
    titleSpacer: { width: 120 },
    title: { flex: 1, textAlign: 'center', fontSize: FONT_SIZE.heading, fontFamily: 'Helvetica-Bold' },
    typeLabel: {
      width: 120,
      color: c.label,
      fontSize: FONT_SIZE.heading,
      fontFamily: 'Courier-BoldOblique',
    },

    frame: { border: rule },
    row: { flexDirection: 'row' },
    cell: { padding: 3, borderRight: rule, borderBottom: rule },
    lastCell: { padding: 3, borderBottom: rule },
    label: { fontSize: FONT_SIZE.tiny, color: c.muted },
    // The real BLs print everything typed in a typewriter face; the form's
    // own labels stay sans-serif.
    value: { fontSize: FONT_SIZE.small, marginTop: 1, fontFamily: 'Courier-Bold' },

    company: { alignItems: 'center', paddingVertical: 4 },
    brand: { fontSize: 16, fontFamily: 'Helvetica-Bold', letterSpacing: 1 },
    // 6.36:1 artwork; width drives the height so it never distorts.
    logo: { width: 185, height: 29, objectFit: 'contain', marginBottom: 3 },
    tagline: { fontSize: FONT_SIZE.small, color: c.label, marginBottom: 2 },
    companyLine: { fontSize: FONT_SIZE.tiny, fontFamily: 'Helvetica-Bold', textAlign: 'center' },
    clause: { fontSize: 4.6, textAlign: 'justify', padding: 2, lineHeight: 1.15 },

    // Vertical budget: A4 (841.89) - 36 padding - 34 footer = ~772pt.
    // Header 256 + routing 52 + ports 26 + cargo header 20 + body 250 +
    // note 12 + freight 26 + foot 74 + title 15 = ~731, leaving headroom for
    // a wrapped address line. Raising any of these overflows to a second
    // sheet, which Phase 3's continuation logic should own -- not an
    // accidental spill from a single-container booking.
    cargoBody: { minHeight: 250, flexDirection: 'row' },
    centreNote: { textAlign: 'center', fontSize: FONT_SIZE.tiny, paddingVertical: 2, borderBottom: rule },
    footNote: { fontSize: FONT_SIZE.tiny, marginTop: 'auto' },
    agent: { fontSize: FONT_SIZE.small, fontFamily: 'Helvetica-Bold' },
  })

  // Column widths as fractions of the frame. The cargo body must line up with
  // the header row above it, so both read from here.
  const COL = { marks: '22%', desc: '53%', gross: '12.5%', meas: '12.5%' }
  // Widths in points, so every typed value wraps inside its own box (and a word too long for the box breaks inside it)
  // rather than printing over the next box: the frame, its two halves, and the text width of a cell `share` of the frame.
  const F = BL_FRAME_W
  const H = F / 2
  const inCell = (share: number) => share * F - 6.7

  const Field = ({
    label,
    value,
    width,
    last = false,
    minHeight = 26,
    pw = F,
  }: {
    label: string
    value?: string
    width: string
    last?: boolean
    minHeight?: number
    /** Width in points of the box the field is a share of. */
    pw?: number
  }) => {
    const bw = (parseFloat(width) / 100) * pw - (last ? 6 : 6.7)
    return (
      <View style={[last ? s.lastCell : s.cell, { width, minHeight }]}>
        <FitText bw={bw} style={s.label}>{label}</FitText>
        {value ? <FitText bw={bw} style={s.value}>{value}</FitText> : null}
      </View>
    )
  }

  return (
    <>
      <View style={s.titleRow}>
        <View style={s.titleSpacer} />
        <Text style={s.title}>{S.title}</Text>
        <Text style={s.typeLabel}>{BL_TYPE_LABEL[snapshot.blType]}</Text>
      </View>

      <View style={s.frame}>
        {/* Header block: parties on the left, company and clauses on the right */}
        <View style={s.row}>
          <View style={{ width: '50%' }}>
            <Field label={S.labels.consignor} value={snapshot.consignor} width="100%" minHeight={88} pw={H} />
            <Field label={S.labels.consignee} value={snapshot.consignee} width="100%" minHeight={84} pw={H} />
            <Field label={S.labels.notify} value={snapshot.notifyAddress} width="100%" minHeight={84} pw={H} />
          </View>

          <View style={{ width: '50%' }}>
            <View style={[s.row, { borderBottom: rule }]}>
              <Text style={{ width: '45%', padding: 3, textAlign: 'right', fontSize: FONT_SIZE.small }}>
                {S.labels.mtdNumber}
              </Text>
              <FitText pw={H} style={{ width: '55%', padding: 3, border: rule, fontSize: FONT_SIZE.small }}>
                {snapshot.blNumber}
              </FitText>
            </View>
            <View style={[s.row, { borderBottom: rule }]}>
              <Text style={{ width: '45%', padding: 3, textAlign: 'right', fontSize: FONT_SIZE.small }}>
                {S.labels.shipmentRef}
              </Text>
              <FitText pw={H} style={{ width: '55%', padding: 3, border: rule, fontSize: FONT_SIZE.small }}>
                {snapshot.shipmentReference}
              </FitText>
            </View>

            {/* Logo artwork has not been supplied, so the brand renders
                typographically at the same footprint. Swapping in the PNG
                later is a one-element change. */}
            <View style={[s.company, { borderBottom: rule }]}>
              {/* The supplied logo already contains the wordmark and the
                  tagline, so it replaces both lines rather than sitting above
                  them. Without it the brand is typeset instead, which keeps
                  the form complete but unmistakably unbranded. */}
              {snapshot.company.logoSrc ? (
                <Image src={snapshot.company.logoSrc} style={s.logo} />
              ) : (
                <>
                  <Text style={s.brand}>KINETIC LINE</Text>
                  <Text style={s.tagline}>{snapshot.company.tagline}</Text>
                </>
              )}
              <FitText bw={H - 8} style={s.companyLine}>{snapshot.company.legalName}</FitText>
              {snapshot.company.addressLines.map((l, i) => (
                <FitText bw={H - 8} key={i} style={s.companyLine}>
                  {l}
                </FitText>
              ))}
              <FitText bw={H - 8} style={s.companyLine}>{snapshot.company.telEmailLine}</FitText>
              <FitText bw={H - 8} style={s.companyLine}>{snapshot.company.webLine}</FitText>
              <FitText bw={H - 8} style={s.companyLine}>{snapshot.company.mtoRegistration}</FitText>
            </View>

            <Text style={[s.clause, { borderBottom: rule }]}>{S.clauseTakenInCharge}</Text>
            <Text style={s.clause}>{S.clauseSurrender}</Text>
          </View>
        </View>

        {/* Routing. Delivery Agent spans the two rows on the right. */}
        <View style={s.row}>
          <View style={{ width: '50%' }}>
            <View style={s.row}>
              <Field label={S.labels.preCarriage} value={snapshot.preCarriageBy} width="50%" pw={H} />
              <Field label={S.labels.portOfReceipt} value={snapshot.portOfReceipt} width="50%" pw={H} />
            </View>
            <View style={s.row}>
              <View style={[s.cell, { width: '50%', minHeight: 26 }]}>
                <View style={s.row}>
                  <Text style={[s.label, { flex: 1 }]}>{S.labels.oceanVessel}</Text>
                  <Text style={s.label}>{S.labels.voyNo}</Text>
                </View>
                <FitText bw={H / 2 - 6.7} style={s.value}>
                  {[snapshot.oceanVessel, snapshot.voyageNo].filter(Boolean).join('  /  ')}
                </FitText>
              </View>
              <Field label={S.labels.portOfLoading} value={snapshot.portOfLoading} width="50%" pw={H} />
            </View>
          </View>
          <Field
            label={S.labels.deliveryAgent}
            value={snapshot.deliveryAgent}
            width="50%"
            last
            minHeight={52}
          />
        </View>

        <View style={s.row}>
          <Field label={S.labels.portOfDischarge} value={snapshot.portOfDischarge} width="25%" />
          <Field label={S.labels.finalPort} value={snapshot.finalPortOfDelivery} width="25%" />
          <Field label={S.labels.modeOfTransport} value={snapshot.modeOfTransport} width="25%" />
          <Field label={S.labels.route} value={snapshot.routeOrTransshipment} width="25%" last />
        </View>

        {/* Cargo block header */}
        <View style={s.row}>
          <View style={[s.cell, { width: COL.marks }]}>
            <Text style={s.label}>{S.labels.marksCol}</Text>
          </View>
          <View style={[s.cell, { width: COL.desc }]}>
            <Text style={s.label}>{S.labels.descriptionCol}</Text>
          </View>
          <View style={[s.cell, { width: COL.gross }]}>
            <Text style={s.label}>{S.labels.grossWeight}</Text>
          </View>
          <View style={[s.lastCell, { width: COL.meas }]}>
            <Text style={s.label}>{S.labels.measurement}</Text>
          </View>
        </View>

        {/* Cargo body. When the content spans sheets, `page` carries this
            sheet's slice; the header block above repeats on every sheet so
            each one is a complete form. */}
        <View style={s.cargoBody}>
          <View style={[s.cell, { width: COL.marks }]}>
            {/* The container numbers always print here. This used to say
                "AS PER ATTACHED CONTAINER SHEET" whenever the sheet was on,
                which hid the very numbers the consignee needs to read off the
                face of the BL. The sheet still follows as an extra page for
                the per-container seal and weight detail. */}
            <FitText bw={inCell(0.22)} style={s.value}>{page ? page.marks : snapshot.marksAndNumbers}</FitText>
          </View>
          <View style={[s.cell, { width: COL.desc }]}>
            <FitText bw={inCell(0.53)} style={s.value}>
              {page ? page.description : snapshot.packagesAndDescription}
            </FitText>
            {page && !page.isLast && (
              <Text style={[s.value, { marginTop: 'auto', fontFamily: 'Helvetica-Bold' }]}>
                {S.continuedOnNextPage}
              </Text>
            )}
          </View>
          <View style={[s.cell, { width: COL.gross }]}>
            {/* As on the real BLs: gross, then net, each with its unit. */}
            {snapshot.grossWeightKgs ? (
              <>
                <Text style={s.value}>GROSS WEIGHT</Text>
                <FitText bw={inCell(0.125)} style={s.value}>{snapshot.grossWeightKgs} KGS</FitText>
              </>
            ) : null}
            {snapshot.netWeightKgs ? (
              <>
                <Text style={[s.value, { marginTop: 4 }]}>NET WEIGHT</Text>
                <FitText bw={inCell(0.125)} style={s.value}>{snapshot.netWeightKgs} KGS</FitText>
              </>
            ) : null}
          </View>
          <View style={[s.lastCell, { width: COL.meas }]}>
            <FitText bw={inCell(0.125) + 0.7} style={s.value}>{snapshot.measurementM3}</FitText>
          </View>
        </View>

        <Text style={s.centreNote}>{S.particularsFurnished}</Text>

        <View style={s.row}>
          {/* The blank format has "PREPAID" pre-printed. Reproducing that
              would misstate a Collect shipment, so the booking value wins. */}
          <Field label={S.labels.freightTerms} value={snapshot.freightTerms} width="25%" />
          <Field label={S.labels.freightPayableAt} value={snapshot.freightPayableAt} width="25%" />
          <Field
            label={S.labels.numberOfOriginals}
            value={numberOfOriginals(snapshot.blType, snapshot.printMode)}
            width="25%"
          />
          <Field label={S.labels.placeAndDate} value={snapshot.placeAndDateOfIssue} width="25%" last />
        </View>

        <View style={s.row}>
          <View style={[s.cell, { width: '50%', minHeight: 74, borderBottom: 'none' }]}>
            <Text style={s.label}>{S.labels.otherParticulars}</Text>
            <FitText bw={inCell(0.5)} style={s.value}>{snapshot.otherParticulars}</FitText>
            <Text style={s.footNote}>{S.weightNotIncluded}</Text>
            <Text style={s.footNote}>{S.termsContinued}</Text>
          </View>
          <View style={{ width: '50%', padding: 3, minHeight: 74 }}>
            <Text style={[s.agent, { color: c.bandBg }]}>{S.asAgent}</Text>
            <FitText bw={H - 6} style={[s.agent, { color: c.bandBg }]}>{snapshot.company.legalName}</FitText>
            <Text style={[s.value, { marginTop: 'auto', textAlign: 'right', fontFamily: 'Helvetica' }]}>
              {S.labels.authorisedSignatory}
            </Text>
          </View>
        </View>
      </View>
    </>
  )
}

/**
 * A complete BL PDF: one or more front sheets, then the backside terms as
 * the last page.
 *
 * Page X of Y counts front sheets only, so the backside is unnumbered and
 * the count comes from paginateBlCargo rather than the renderer.
 *
 * `backsideSrc` is the terms artwork. Until Siddharth supplies it (O5) the
 * caller passes nothing and a placeholder page prints instead, clearly
 * marked -- a BL that silently omitted its terms would look complete and be
 * worthless, which is the worse failure.
 */
export function BlDocument({
  snapshot,
  backsideSrc,
}: {
  snapshot: BlSnapshot
  backsideSrc?: string
}) {
  // A Kinetic BL (its snapshot carries the Kinetic cargo layout) prints on Kinetic's own form, with Kinetic's backside.
  if (snapshot.kl) return <KlBlDocument snapshot={snapshot} />
  const scan = isMonochromeBl(snapshot.blType, snapshot.printMode)
  const { pages, totalFrontSheets } = paginateBlCargo(snapshot)
  const withBackside = printsBackside(snapshot.blType)

  return (
    <Document title={(snapshot.blNumber || 'BL') + ' ' + snapshot.blType}>
      {pages.map((page) => (
        <DocPage
          key={page.pageNumber}
          scan={scan}
          padding={18}
          // The real BLs carry no footer. It is kept only when the cargo
          // runs onto continuation sheets, where "Page X of Y" is needed to
          // see that nothing is missing.
          numbered={false}
          footerLeft={totalFrontSheets > 1 ? snapshot.blNumber : undefined}
          footerRight={totalFrontSheets > 1 ? 'Page ' + page.pageNumber + ' of ' + totalFrontSheets : undefined}
        >
          <BlFrontSheet snapshot={snapshot} page={page} />
        </DocPage>
      ))}

      {/* The container sheet is part of the same document, between the front
          and the terms, as on the real BLs. */}
      {snapshot.useContainerSheet && snapshot.containers.length > 0 && (
        <ContainerAttachPages snapshot={snapshot} />
      )}

      {withBackside && <BlBackside scan={scan} src={backsideSrc} />}
    </Document>
  )
}

/**
 * The terms page appended to every BL except a Draft. Unnumbered and always
 * last. Stamps and signatures never appear here.
 */
export function BlBackside({ scan = false, src }: { scan?: boolean; src?: string }) {
  const c = palette(scan)
  // Rendered as a bare Page rather than through DocPage: DocPage always
  // reserves 34pt at the foot for the Page X of Y footer, and a full-bleed
  // backside image sized against that shorter box overflows and wraps onto a
  // second sheet -- a three-page BL where two are the same terms. The
  // backside carries no footer and is never numbered, so it owns its page
  // outright, at exact A4, and is pinned with wrap={false}.
  return (
    <Page size="A4" style={{ backgroundColor: '#FFFFFF' }} wrap={false}>
      {src ? (
        <Image src={src} style={{ width: A4.width, height: A4.height, objectFit: 'fill' }} />
      ) : (
        <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 }}>
          <Text style={{ fontSize: FONT_SIZE.heading, fontFamily: 'Helvetica-Bold', color: c.text }}>
            TERMS AND CONDITIONS
          </Text>
          <Text
            style={{
              marginTop: 12,
              fontSize: FONT_SIZE.body,
              textAlign: 'center',
              color: c.muted,
            }}
          >
            Backside artwork has not been uploaded. This placeholder stands in
            its place so the page count and ordering are correct; it is not a
            substitute for the carrier's terms and this BL must not be issued
            to a customer in this state.
          </Text>
        </View>
      )}
    </Page>
  )
}
