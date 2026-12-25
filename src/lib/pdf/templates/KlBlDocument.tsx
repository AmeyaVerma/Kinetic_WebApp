import { Document, Font, Image, Page, Text, View } from '@react-pdf/renderer'
import type { BlSnapshot } from '../blSnapshot'
import { BL_TYPE_LABEL, numberOfOriginals, printsBackside } from '../strings/bl'
import { isMonochromeBl } from '../colourMode'
import { KL_CONT, KL_FONT, KL_FORM, KL_NON_NEGOTIABLE, KL_NO_ORIGINALS, KL_PAGE, KL_RELABEL, klBlSheets, type KlSheet } from '../klBlLayout'
import formColour from '../kinetic/blform/kl-bl-form.jpg'
import formGrey from '../kinetic/blform/kl-bl-form-grey.jpg'
import backColour from '../kinetic/blform/kl-bl-backside.png'
import backGrey from '../kinetic/blform/kl-bl-backside-grey.png'

/**
 * The Kinetic Line BL, on Kinetic's own form (Siddharth, 21 Dec: "i am sending the bl format, make sure to use the same").
 *
 * The page is the blank form scanned from his BL KLSOHNSA000542, and every value is typed on it at the spot the real BL
 * uses (klBlLayout.ts). His words later that day, "make the text look better": the values are typed in Inter, the ERP's
 * document font, bold for names, numbers and key values. The terms he sent print as the last page of every BL except a Draft.
 * Reads only the snapshot, so an issued BL reprints identically.
 */

/** From the top of a text box to its baseline, as a share of the font size (Inter, measured: see the BL tests' notes). */
const ASCENT = 0.97

/** Inter as deployed with the app (public/fonts). Registered once, under its own name so no other document is affected. */
export const KL_FONT_FILES = { regular: '/fonts/Inter-Regular.woff', bold: '/fonts/Inter-Bold.woff' }
let registered = ''
function registerFont(files: { regular: string; bold: string }) {
  const key = files.regular + files.bold
  if (registered === key) return
  Font.register({ family: 'KlBlText', fonts: [{ src: files.regular, fontWeight: 400 }, { src: files.bold, fontWeight: 700 }] })
  // Words are never split with a hyphen on a transport document.
  Font.registerHyphenationCallback((word) => [word])
  registered = key
}

/** The backside Siddharth sent (21 Dec), for the separate Backside download. */
export const KL_BACKSIDE = { colour: backColour, grey: backGrey }

/** Front sheets of a Kinetic BL: the pages that take the signature and stamps (the backside never does). */
export function klFrontSheetCount(snapshot: BlSnapshot): number {
  return klBlSheets(snapshot, { label: '', originals: '' }).length
}

/** Image sources, swappable so a script or test can point at files on disk. */
export interface KlBlArt {
  form?: string
  formGrey?: string
  back?: string
  backGrey?: string
  /** Font files, for a script that renders outside the browser. */
  fonts?: { regular: string; bold: string }
}

export function KlBlDocument({ snapshot, art = {} }: { snapshot: BlSnapshot; art?: KlBlArt }) {
  registerFont(art.fonts ?? KL_FONT_FILES)
  const mono = isMonochromeBl(snapshot.blType, snapshot.printMode)
  const sheets = klBlSheets(snapshot, {
    label: BL_TYPE_LABEL[snapshot.blType],
    originals: KL_NON_NEGOTIABLE[snapshot.blType] ? KL_NO_ORIGINALS : numberOfOriginals(snapshot.blType, snapshot.printMode),
  })
  const form = mono ? (art.formGrey ?? formGrey) : (art.form ?? formColour)
  const back = mono ? (art.backGrey ?? backGrey) : (art.back ?? backColour)
  return (
    <Document title={(snapshot.blNumber || 'BL') + ' ' + snapshot.blType}>
      {sheets.map((sh) => (
        // No wrap={false} here: with every child placed absolutely it makes react-pdf size the page to 0 high.
        <Page key={sh.sheet} size="A4" style={{ backgroundColor: '#FFFFFF' }}>
          {sh.kind === 'continuation' ? <ContinuationFrame mono={mono} /> : <Image
            src={form}
            style={{
              position: 'absolute',
              left: KL_FORM.x,
              top: KL_PAGE.height - KL_FORM.y - KL_FORM.height,
              width: KL_FORM.width,
              height: KL_FORM.height,
            }}
          />}
          {sh.kind === 'form' &&
            KL_RELABEL.map((r) => [
              <View key={r.text + 'p'} style={{ position: 'absolute', left: r.patch.left, top: r.patch.top, width: r.patch.right - r.patch.left, height: r.patch.bottom - r.patch.top, backgroundColor: '#FFFFFF' }} />,
              <Text
                key={r.text}
                style={{
                  position: 'absolute',
                  ...(r.centre !== undefined ? { left: r.centre - 70, width: 140, textAlign: 'center' as const } : { left: r.left }),
                  top: r.top,
                  fontFamily: 'Helvetica',
                  fontSize: 8.6,
                  color: '#1A1A1A',
                }}
              >
                {r.text}
              </Text>,
            ])}
          {sh.texts.map((t, i) => {
            const size = t.size ?? KL_FONT.size
            return (
              <Text
                key={i}
                style={{
                  position: 'absolute',
                  left: t.x,
                  top: KL_PAGE.height - t.y - size * ASCENT,
                  fontFamily: 'KlBlText',
                  fontWeight: t.bold ? 700 : 400,
                  fontSize: size,
                  lineHeight: 1,
                  color: mono ? '#000000' : (t.color ?? '#000000'),
                  width: KL_PAGE.width - t.x,
                }}
              >
                {t.text}
              </Text>
            )
          })}
        </Page>
      ))}
      {printsBackside(snapshot.blType) && (
        <Page size="A4" style={{ backgroundColor: '#FFFFFF' }} wrap={false}>
          <Image src={back} style={{ width: KL_PAGE.width, height: KL_PAGE.height, objectFit: 'fill' }} />
        </Page>
      )}
    </Document>
  )
}

/** Top of a box placed by its bottom-left PDF coordinates. */
const top = (y: number) => KL_PAGE.height - y

/**
 * The printed parts of a continuation sheet: title, the cargo table with the form's column headings, and the As Agent box
 * where the signature and stamp land (the same spot as on the form). Drawn rather than scanned, as there is no blank for it.
 */
function ContinuationFrame({ mono }: { mono: boolean }) {
  const c = KL_CONT
  const line = '0.7pt solid #000000'
  const head = { position: 'absolute' as const, fontFamily: 'KlBlText', fontSize: 7, color: '#444444', textAlign: 'center' as const }
  const x = [c.frame.left, ...c.cols, c.frame.right]
  const heads = [
    'Marks and Numbers,\nContainers, Pkgs',
    'Marks and Numbers, Number of Packages, Kinds of Packages,\nGeneral Description of goods (said to contain)',
    'Gross Weight\nKgs.',
    'Measurement\nM3',
  ]
  return (
    <>
      <Text style={{ position: 'absolute', left: 0, width: KL_PAGE.width, top: top(c.title) - 11, textAlign: 'center', fontFamily: 'KlBlText', fontWeight: 700, fontSize: 12 }}>
        MULTI-MODAL TRANSPORT DOCUMENT
      </Text>
      {/* Outer frame */}
      <View style={{ position: 'absolute', left: c.frame.left, top: top(c.frame.top), width: c.frame.right - c.frame.left, height: c.frame.top - c.frame.bottom, border: line }} />
      {/* Heading row and the line under the table */}
      <View style={{ position: 'absolute', left: c.frame.left, top: top(c.headBottom), width: c.frame.right - c.frame.left, borderTop: line }} />
      <View style={{ position: 'absolute', left: c.frame.left, top: top(c.tableBottom), width: c.frame.right - c.frame.left, borderTop: line }} />
      {c.cols.map((cx) => (
        <View key={cx} style={{ position: 'absolute', left: cx, top: top(c.frame.top), height: c.frame.top - c.tableBottom, borderLeft: line }} />
      ))}
      {heads.map((h, i) => (
        <Text key={i} style={{ ...head, left: x[i], width: x[i + 1] - x[i], top: top(c.frame.top) + 4 }}>{h}</Text>
      ))}
      <Text style={{ position: 'absolute', left: c.frame.left, width: c.frame.right - c.frame.left, top: top(c.tableBottom) - 10, textAlign: 'center', fontFamily: 'KlBlText', fontSize: 7 }}>
        Particulars above furnished by shipper/consignor
      </Text>
      {/* As Agent box, bottom right, over the same spot as the form's */}
      <View style={{ position: 'absolute', left: 365, top: top(c.tableBottom), height: c.tableBottom - c.frame.bottom, borderLeft: line }} />
      <Text style={{ position: 'absolute', left: 369, top: top(c.tableBottom) + 4, fontFamily: 'KlBlText', fontWeight: 700, fontSize: 7.5, color: mono ? '#000000' : '#1F3A93' }}>
        {'As Agent,\nKINETIC INTERNATIONAL LOGISTICS PVT. LTD.'}
      </Text>
      <Text style={{ position: 'absolute', left: 369, width: 205, top: top(c.frame.bottom) - 13, textAlign: 'right', fontFamily: 'KlBlText', fontSize: 8 }}>
        Authorised Signatory
      </Text>
    </>
  )
}

export type { KlSheet }
