/** kr/023: a person's request to see, correct or delete what the company keeps about them (SQL 4008). */
export interface DataRequest {
  id: string; no: number; kind: 'See' | 'Correct' | 'Delete'; body: string; asked_by: string | null; person_name: string; person_email: string | null; company_name: string | null
  source: string; asked_on: string; due_on: string; status: 'Open' | 'Done' | 'Refused'; reply: string | null; answered_at: string | null; answered_by: string | null
}

export function dueLine(due: string, today: string): { text: string; late: boolean; soon: boolean } {
  const d = Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000)
  return { late: d < 0, soon: d >= 0 && d <= 7, text: d < 0 ? `${-d} day${d === -1 ? '' : 's'} late` : d === 0 ? 'Due today' : `${d} day${d === 1 ? '' : 's'} left` }
}

/** The usual answer. The part in [ ] is filled in by the Admin; it cannot be sent before that. */
export function usualReply(r: Pick<DataRequest, 'kind' | 'person_name' | 'no'>, company: string): string {
  const what = r.kind === 'See' ? 'This is what we keep about you: [list it].'
    : r.kind === 'Correct' ? 'We corrected this: [what was changed].'
    : 'We removed this: [what was removed].\n\nWe must keep invoices, payments and shipment papers, with the names on them, for as long as GST, income tax and Customs law asks. We do not use them for anything else.'
  return `Dear ${r.person_name},\n\nThank you for your request no. ${r.no}. ${what}\n\nIf something is still not right, reply to us and we will look at it again.\n\n${company}`
}
