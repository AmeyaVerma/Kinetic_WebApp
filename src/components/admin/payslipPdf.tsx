/** RKS final A (People and salary): a one-page PDF payslip for one person and one month. Loaded only when someone downloads one. */
export interface PayslipData {
  company: string
  /** The company's own colour; RKS blue when not given. */
  accent?: string
  month: string // YYYY-MM
  name: string
  code: string | null
  role: string
  gross: number
  leaveDays: number
  leaveDeduct: number
  advanceDeduct: number
  net: number
  paidAt: string | null
  bank: string | null
}

const money = (n: number) => `INR ${n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export const monthLabel = (m: string) => {
  const [y, mo] = m.split('-').map(Number)
  return new Date(y, (mo || 1) - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' })
}

export async function downloadPayslip(d: PayslipData) {
  const { Document, Page, Text, View, StyleSheet, pdf } = await import('@react-pdf/renderer')
  const s = StyleSheet.create({
    page: { padding: 36, fontSize: 10, fontFamily: 'Helvetica', color: '#111827' },
    head: { borderBottomWidth: 2, borderBottomColor: d.accent ?? '#0A3FB4', paddingBottom: 8, marginBottom: 16 },
    company: { fontSize: 16, fontFamily: 'Helvetica-Bold', color: d.accent ?? '#0A3FB4' },
    title: { fontSize: 12, marginTop: 4 },
    row: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5, borderBottomWidth: 0.5, borderBottomColor: '#E5E7EB' },
    label: { color: '#4B5563' },
    bold: { fontFamily: 'Helvetica-Bold' },
    box: { marginTop: 14 },
    net: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8, marginTop: 6, borderTopWidth: 1.5, borderTopColor: '#111827' },
    foot: { marginTop: 24, fontSize: 8, color: '#6B7280' },
  })
  const Row = ({ l, v, b }: { l: string; v: string; b?: boolean }) => (
    <View style={s.row}><Text style={s.label}>{l}</Text><Text style={b ? s.bold : {}}>{v}</Text></View>
  )
  const doc = (
    <Document title={`Payslip ${d.name} ${d.month}`}>
      <Page size="A4" style={s.page}>
        <View style={s.head}>
          <Text style={s.company}>{d.company}</Text>
          <Text style={s.title}>Payslip for {monthLabel(d.month)}</Text>
        </View>
        <Row l="Name" v={d.name} b />
        {d.code ? <Row l="Employee code" v={d.code} /> : null}
        <Row l="Role" v={d.role || '-'} />
        {d.bank ? <Row l="Paid to" v={d.bank} /> : null}
        <View style={s.box}>
          <Row l="Monthly salary" v={money(d.gross)} />
          <Row l={`Leave deduction (${d.leaveDays} ${d.leaveDays === 1 ? 'day' : 'days'})`} v={d.leaveDeduct ? `- ${money(d.leaveDeduct)}` : money(0)} />
          <Row l="Advance taken out" v={d.advanceDeduct ? `- ${money(d.advanceDeduct)}` : money(0)} />
          <View style={s.net}><Text style={s.bold}>Net pay</Text><Text style={s.bold}>{money(d.net)}</Text></View>
        </View>
        <Text style={s.foot}>{d.paidAt ? `Paid on ${new Date(d.paidAt).toLocaleDateString('en-IN')}.` : 'Not marked paid yet.'} This payslip is made by the ERP from the salary run; it is not a bank document.</Text>
      </Page>
    </Document>
  )
  const blob = await pdf(doc).toBlob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `Payslip-${d.name.replace(/\s+/g, '-')}-${d.month}.pdf`
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}
