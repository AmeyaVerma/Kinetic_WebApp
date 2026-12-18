import { Image, Text, View, StyleSheet } from '@react-pdf/renderer'
import { A4, FONT_SIZE, palette } from '../theme'
import { FitText } from './FitText'

/** Width of the text area of a page with `padding` on each side (DocPage's default is 24). */
export const contentWidth = (padding = 24) => A4.width - 2 * padding
const pct = (v: string, of: number) => (v.trim().endsWith('%') ? (parseFloat(v) / 100) * of : parseFloat(v) || of)

/**
 * The company block that heads the five operational documents.
 *
 * All five blank formats carry the same block with small differences: the
 * CRO, Onboard and Off Loading letters set it to the right of a Date/To
 * column, while the CAN and DO centre it. `align` covers that rather than
 * five near-identical copies drifting apart.
 *
 * The GST address is printed together with "MUMBAI 400072" exactly as the
 * blanks do -- it reads oddly, but it is the registered wording and is not
 * ours to tidy.
 */
export interface LetterheadCompany {
  /**
   * Signed URL for the logo artwork. It prints above the legal name, as on
   * the printed letterhead; without it the block is text only.
   */
  logoSrc?: string
  legalName: string
  corporateAddress: string
  gstAddress: string
  tel: string
  email: string
  website: string
}

export function Letterhead({
  company,
  align = 'left',
  scan = false,
  upper = false,
  width = contentWidth(),
}: {
  company: LetterheadCompany
  align?: 'left' | 'center'
  scan?: boolean
  upper?: boolean
  /** Width of the box the block sits in, in points: a long name, address or email wraps inside it. */
  width?: number
}) {
  const c = palette(scan)
  const s = StyleSheet.create({
    wrap: { alignItems: align === 'center' ? 'center' : 'flex-start' },
    logo: {
      // 6.36:1 artwork. Width drives height so it never distorts.
      width: 132,
      height: 21,
      objectFit: 'contain',
      marginBottom: 3,
      alignSelf: align === 'center' ? 'center' : 'flex-start',
    },
    name: {
      fontSize: FONT_SIZE.label,
      fontFamily: 'Helvetica-Bold',
      textAlign: align,
      color: c.text,
    },
    line: { fontSize: FONT_SIZE.tiny, textAlign: align, color: c.text },
  })

  const t = (v: string) => (upper ? v.toUpperCase() : v)

  return (
    <View style={s.wrap}>
      {company.logoSrc ? <Image src={company.logoSrc} style={s.logo} /> : null}
      <FitText bw={width} style={s.name}>{t(company.legalName)}</FitText>
      <FitText bw={width} style={s.line}>{t('Corporate Address- ' + company.corporateAddress)}</FitText>
      <FitText bw={width} style={s.line}>{t('GST ADD - ' + company.gstAddress + ' MUMBAI 400072')}</FitText>
      <FitText bw={width} style={s.line}>
        {t(
          'Tel: ' + company.tel + ' Fax: , Email: ' + company.email + ', website: ' + company.website,
        )}
      </FitText>
    </View>
  )
}

/**
 * "Label : value" on one line, the layout every one of these documents uses
 * for its header fields. Blank values print the label and an empty colon,
 * matching the blank formats rather than hiding the row.
 */
export function LabeledField({
  label,
  value,
  width = '50%',
  scan = false,
  bold = false,
  labelWidth = '42%',
  pw = contentWidth(),
}: {
  label: string
  value?: string
  width?: string
  scan?: boolean
  bold?: boolean
  labelWidth?: string
  /** Width in points of the box the field sits in (`width` is a share of it): a long value wraps inside its own space. */
  pw?: number
}) {
  const c = palette(scan)
  const fw = pct(width, pw)
  const lw = pct(labelWidth, fw)
  return (
    <View style={{ width, flexDirection: 'row', paddingVertical: 1.5 }}>
      <FitText bw={lw} style={{ width: labelWidth, fontSize: FONT_SIZE.small, color: c.text }}>{label}</FitText>
      <Text style={{ fontSize: FONT_SIZE.small, color: c.text }}>: </Text>
      <FitText
        bw={fw - lw - 4.5}
        style={{
          flex: 1,
          fontSize: FONT_SIZE.small,
          color: c.text,
          fontFamily: bold ? 'Helvetica-Bold' : 'Helvetica',
        }}
      >
        {value ?? ''}
      </FitText>
    </View>
  )
}

/** Sign-off block shared by four of the five documents. */
export function SignOff({
  legalName,
  scan = false,
  thanking = 'Thanking you',
  upper = false,
  width = contentWidth(),
}: {
  legalName: string
  scan?: boolean
  thanking?: string
  upper?: boolean
  width?: number
}) {
  const c = palette(scan)
  const t = (v: string) => (upper ? v.toUpperCase() : v)
  return (
    <View style={{ marginTop: 14 }}>
      <Text style={{ fontSize: FONT_SIZE.small, color: c.text }}>{t(thanking)}</Text>
      <FitText bw={width} style={{ fontSize: FONT_SIZE.small, fontFamily: 'Helvetica-Bold', color: c.text }}>
        {t('For ' + legalName)}
      </FitText>
      <Text style={{ marginTop: 22, fontSize: FONT_SIZE.small, color: c.text }}>
        {t('Authorised Signatory')}
      </Text>
    </View>
  )
}
