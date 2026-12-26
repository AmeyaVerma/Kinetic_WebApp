import { Document, Image, Page, Text, View } from '@react-pdf/renderer'
import type { Fonts } from './InvoiceDocument'
import { C, Footer, LH, MM, PAGE_PAD, px, sz, weightOf, type W } from './docKit'
import { countsOf, groupRows, linesOf, type CheckGroup, type CheckReport, type CheckRow } from '../../weeklyCheck'
import { fmtDate } from '../../dates'

/** The weekly check on one or two A4 pages: what to correct, what is missing, what was corrected, and one line on the system. */
export function WeeklyCheckDocument({ rep, rows, f, logo, short = 'RKS', author = 'RKS Global Logistics' }: { rep: CheckReport; rows: CheckRow[]; f: Fonts; logo: string | null; short?: string; author?: string }) {
  const w = weightOf(f)
  const say = (s: string) => s.replace(/₹\s?/g, 'Rs ') // the rupee sign runs into the figures in the PDF font
  const open = rows.filter((r) => r.state === 'open')
  const correct = open.filter((r) => r.grp === 'correct')
  const missing = open.filter((r) => r.grp === 'missing')
  const fixed = rows.filter((r) => r.state === 'fixed')
  const n = countsOf(rows, rep)
  const figures: [string, string, string][] = [[String(n.correct), 'To correct', C.orange], [String(n.missing), 'Major things missing', C.blue], ...(n.fresh === null ? [] : [[String(n.fresh), 'New this week', C.navy], [String(n.fixed), 'Corrected or closed', '#15803d']] as [string, string, string][])]
  return (
    <Document title={`${short} weekly check ${fmtDate(rep.for_day)}`} author={author}>
      <Page size="A4" style={{ ...PAGE_PAD, ...w(400), fontSize: sz(8), color: C.ink, lineHeight: LH }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', borderBottomWidth: px(2.2), borderBottomColor: C.blue, borderBottomStyle: 'solid', paddingBottom: px(7), marginBottom: px(8) }}>
          {logo ? <Image src={logo} style={{ height: px(32), ...(short === 'RKS' ? { width: px(32) * (535 / 184) } : {}), marginRight: px(14) }} /> : <Text style={{ ...w(700), fontSize: sz(18), color: C.blue, marginRight: px(14) }}>{short}</Text>}
          <View style={{ flex: 1 }}>
            <Text style={{ ...w(700), fontSize: sz(14), color: C.navy, lineHeight: 1.25 }}>Weekly check</Text>
            <Text style={{ fontSize: sz(8), color: C.muted }}>{fmtDate(rep.for_day)} · Private</Text>
          </View>
          {figures.map(([value, label, colour]) => (
            <View key={label} style={{ alignItems: 'flex-end', marginLeft: px(18) }}>
              <Text style={{ ...w(700), fontSize: sz(15), color: colour, lineHeight: 1.1 }}>{value}</Text>
              <Text style={{ fontSize: sz(7), color: C.muted }}>{label}</Text>
            </View>
          ))}
        </View>
        <Block title="Correct now" empty="Nothing to correct." groups={groupRows(correct)} rep={rep} w={w} say={say} colour={C.orange} />
        <Block title="Major things missing" empty="Nothing major is missing." groups={groupRows(missing)} rep={rep} w={w} say={say} colour={C.blue} />
        {fixed.length > 0 && (
          <View style={{ marginTop: px(8) }}>
            <Head title="Corrected or closed since last week" n={fixed.length} w={w} colour="#15803d" />
            {groupRows(fixed).map((g) => (
              <Text key={g.rule} style={{ fontSize: sz(7.6), marginTop: px(1) }}><Text style={w(700)}>{g.title}: </Text>{linesOf(g, { ...rep, is_first: true }).map((l) => l.refs).filter(Boolean).join(', ')}</Text>
            ))}
          </View>
        )}
        {rep.health && <View wrap={false} style={{ marginTop: px(9), backgroundColor: C.soft, borderRadius: 3, paddingVertical: px(5), paddingHorizontal: px(8) }}><Text style={{ fontSize: sz(7.6) }}><Text style={w(700)}>System: </Text>{rep.health}</Text></View>}
        <Footer w={w} left={`${short} weekly check · ${fmtDate(rep.for_day)}`} right="Private" />
      </Page>
    </Document>
  )
}

function Head({ title, n, w, colour }: { title: string; n: number; w: W; colour: string }) {
  return <Text minPresenceAhead={40} style={{ ...w(700), fontSize: sz(9.5), color: C.navy, borderLeftWidth: px(3), borderLeftColor: colour, borderLeftStyle: 'solid', paddingLeft: px(6), marginBottom: px(3) }}>{title} ({n})</Text>
}

function Block({ title, empty, groups, rep, w, say, colour }: { title: string; empty: string; groups: CheckGroup[]; rep: CheckReport; w: W; say: (s: string) => string; colour: string }) {
  const refW = 34 * MM
  return (
    <View style={{ marginTop: px(6) }}>
      <Head title={title} n={groups.reduce((a, g) => a + g.rows.length, 0)} w={w} colour={colour} />
      {groups.length === 0 && <Text style={{ color: C.muted }}>{empty}</Text>}
      {groups.map((g) => {
        const lines = linesOf(g, rep)
        return (
          <View key={g.rule} style={{ borderTopWidth: 0.75, borderTopColor: C.line, borderTopStyle: 'solid', paddingTop: px(2.5), paddingBottom: px(2.5) }} wrap={lines.length > 8}>
            <View style={{ flexDirection: 'row' }}>
              <Text style={{ flex: 1, fontSize: sz(8) }}><Text style={w(700)}>{g.title}{g.rows.length > 1 ? ` (${g.rows.length})` : ''}</Text><Text style={{ color: C.muted }}>  {g.fix}</Text></Text>
              <Text style={{ width: 34 * MM, textAlign: 'right', fontSize: sz(7.4), color: C.muted }}>{g.who}</Text>
            </View>
            {lines.map((l, i) => {
              const many = l.refs.length > 20 && l.refs.includes(', ') // a run of bookings: the text first, then the numbers
              return (
                <View key={i} style={{ flexDirection: 'row', marginTop: px(0.5) }}>
                  {!many && <Text style={{ ...w(700), width: refW, fontSize: sz(7.6), color: C.blue, paddingRight: 4 }}>{l.refs}</Text>}
                  <Text style={{ flex: 1, fontSize: sz(7.6) }}>{say(l.what)}{many ? <Text style={{ ...w(700), color: C.blue }}>: {l.refs}</Text> : null}</Text>
                  {l.age ? <Text style={{ width: 16 * MM, textAlign: 'right', fontSize: sz(7.2), color: l.age === 'New' ? C.orange : C.muted }}>{l.age}</Text> : null}
                </View>
              )
            })}
          </View>
        )
      })}
    </View>
  )
}
