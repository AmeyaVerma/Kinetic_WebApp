export interface PrivacyText {
  /** true: the page says "Draft, not yet approved" at the top */
  draft: boolean
  /** Date of the text, e.g. "5 January 2027". Empty = "to be filled" */
  date: string
  contact: { name: string; email: string; phone: string; address: string }
  intro: string
  sections: { title: string; points: string[] }[]
}
