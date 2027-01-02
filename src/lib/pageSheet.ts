import { isMoneyColumn, isMoneyHeader } from './exportRules.ts'

/** kr/124: what a page shows, read from the page itself, as plain tables: the same columns, words and order the person has in front of them, so a download never holds a column that is not theirs to see. */
export interface PageTable { title: string; headers: string[]; rows: string[][]; total?: string[] }

const ACTIONS = /^(open( details)? ›|(tap|click|press) (an?|on|the) .*|rates?|open|edit|delete|remove|view|review|add|more|download|print|copy|call|show|hide|change|upload|approve|reject|send|pdf|excel|csv|select|pick|clear|close|menu|start|show (fewer|less|\d+ more|all.*)|save view|→|↗|›|⋯|…|\.\.\.)$/i
/** A button that does something to the row, by its first word; a button that carries the row's own words (a booking number, a name) is kept. */
const DOES = /^(record|mark|make|enter|raise|set|connect|match|add|edit|open|upload|download|send|remove|delete|cancel|approve|reject|review|check|view|show|hide|continue|discard|re-?issue|copy)\b/i
const NOT_DATA = 'svg,script,style,template,input[type=checkbox],input[type=radio],input[type=file],.sr-only,[aria-hidden=true],[data-no-export]'
const tidy = (s: string) => s.replace(/[\u00a0\s]+/g, ' ').trim()

/** The words of one cell or row, one entry for each line or block in it. */
export function blocks(el: Element): string[] {
  const out: string[] = ['']
  const cut = () => { if (out[out.length - 1].trim()) out.push('') }
  const walk = (n: Node) => {
    if (n.nodeType === 3) { out[out.length - 1] += n.textContent ?? ''; return }
    if (n.nodeType !== 1) return
    const e = n as HTMLElement
    if (e.matches(NOT_DATA)) return
    if (e instanceof HTMLSelectElement) { cut(); out[out.length - 1] += e.selectedOptions[0]?.textContent ?? ''; cut(); return }
    if (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement) { cut(); out[out.length - 1] += e.value; cut(); return }
    // a tick or an empty ring: what it stands for is in its label
    if (e.matches('[role=img][aria-label]')) { cut(); out[out.length - 1] += e.getAttribute('aria-label') ?? ''; cut(); return }
    const said = tidy(e.textContent ?? '')
    if ((e.tagName === 'BUTTON' || e.tagName === 'A') && ACTIONS.test(said) || (e.tagName === 'BUTTON' && e !== el && said.length < 40 && DOES.test(said))) return
    const s = getComputedStyle(e)
    if (s.display === 'none' || s.visibility === 'hidden') return
    if (parseFloat(s.marginLeft) + parseFloat(s.paddingLeft) > 1) out[out.length - 1] += ' '
    const own = e !== el && !/^(inline|contents|ruby)/.test(s.display) || e.tagName === 'BR'
    if (own) cut()
    e.childNodes.forEach(walk)
    if (own) cut()
  }
  el.childNodes.forEach(walk)
  return out.map(tidy).filter((x) => x && x !== '·' && !ACTIONS.test(x))
}
const words = (el: Element) => blocks(el).join(', ').replace(/ ?· ?,|, ·/g, ' ·')

const seen = (e: Element) => e.getClientRects().length > 0 || getComputedStyle(e).display === 'contents'
/** Shown, or the wide table that a phone replaces by cards (it holds every column). */
const counts = (e: Element) => seen(e) || !!e.closest('[data-export-table]')

/** The heading a list stands under: the nearest one before it, inside its own card. */
function titleOf(el: Element, root: Element): string {
  for (let p: Element | null = el; p && p !== root; p = p.parentElement) {
    for (let s = p.previousElementSibling; s; s = s.previousElementSibling) {
      const h = s.matches('h1,h2,h3,h4') ? s : s.querySelector('h2,h3,h4')
      if (h && !s.querySelector('table')) return blocks(h)[0] ?? ''
    }
  }
  return ''
}

/** Drops the columns that hold nothing: the tick box, the buttons at the end. */
export function trimTable(t: PageTable): PageTable {
  const n = Math.max(t.headers.length, ...t.rows.map((r) => r.length), 0)
  const named = t.headers.some(Boolean)
  // under named columns, one without a name holds the row's chips and buttons
  const keep = Array.from({ length: n }, (_, i) => (named ? !!t.headers[i] || (i < n - 1 && t.rows.some((r) => r[i])) : t.rows.some((r) => r[i] && r[i] !== '—')))
  const pick = (r: string[]) => keep.flatMap((k, i) => (k ? [r[i] ?? ''] : []))
  return { ...t, headers: pick(t.headers), rows: t.rows.map(pick), total: t.total && pick(t.total) }
}

function readTable(t: HTMLTableElement, root: Element): PageTable | null {
  const head = t.tHead?.rows.length ? t.tHead.rows[t.tHead.rows.length - 1] : null
  // a cell of two lines (the date over the port) may be two columns in the file: the heading says which (DataTable's exportAs)
  const as = head ? [...head.cells].map((c) => c.getAttribute('data-export-as')?.split('|')) : []
  const cellsOf = (r: HTMLTableRowElement) => [...r.cells].flatMap((c, i) => {
    const names = r.cells.length === as.length ? as[i] : undefined
    if (names && names.length > 1) { const b = blocks(c); return names.map((_, k) => (k < names.length - 1 ? b[k] ?? '' : b.slice(k).join(', '))) }
    return [words(c), ...Array<string>(Math.max(0, c.colSpan - 1)).fill('')]
  })
  let headers = head ? [...head.cells].flatMap((c, i) => as[i] ?? [tidy(blocks(c).join(' ')), ...Array<string>(Math.max(0, c.colSpan - 1)).fill('')]) : []
  const rows: string[][] = []
  for (const b of t.tBodies) for (const r of b.rows) {
    if (!t.closest('[data-export-table]') && !seen(r)) continue
    if (!head && !headers.length && r.cells.length > 1 && [...r.cells].every((c) => c.tagName === 'TH')) { headers = cellsOf(r); continue }
    const x = cellsOf(r)
    if (x.some(Boolean)) rows.push(x)
  }
  const foot = t.tFoot?.rows[0]
  if (!rows.length) return null
  return trimTable({ title: titleOf(t, root), headers, rows, total: foot ? cellsOf(foot) : undefined })
}

const PICKERS = 'nav,form,dialog,[role=tablist],[role=radiogroup],[role=listbox],[role=menu],[role=group],[role=toolbar],.dt-bar,.page-header,select,label,[data-no-export]'
const isPicker = (e: Element) => e.matches('[role=tab],[role=radio],[role=option],[aria-pressed],label,option')
/** A row of filter chips, boxes to pick from and buttons: each is one control with one word on it, not a line of a list. */
const isControl = (e: Element) => (e.matches('button,select,input') || !!e.querySelector('select,input') || (e.children.length === 1 && e.children[0].matches('button'))) && blocks(e).length < 2
const kindOf = (e: Element) => `${e.tagName}.${(e.getAttribute('class') ?? '').split(/\s+/).slice(0, 3).join('.')}`

/** A list drawn without a table: two or more like children under one parent (or the lines of a ul), each with words of its own. */
function readLists(root: Element, tables: Element[]): { at: Element; t: PageTable }[] {
  const out: { at: Element; t: PageTable }[] = []
  const walk = (e: Element) => {
    if (e.matches(PICKERS) || e.matches('table,svg') || !seen(e)) return
    const kids = [...e.children].filter((k) => seen(k) && !k.matches('svg'))
    const byKind = new Map<string, Element[]>()
    for (const k of kids) byKind.set(kindOf(k), [...(byKind.get(kindOf(k)) ?? []), k])
    const like = [...byKind.values()].sort((a, b) => b.length - a.length)[0] ?? []
    const list = e.matches('ul,ol,[role=list],dl') ? kids : like.length > 1 && like.length >= kids.length - 1 ? like : []
    // cards that each hold a table or a heading and lines of their own are read one by one
    const nested = list.some((k) => tables.some((t) => k.contains(t)) || k.querySelector('h2,h3,ul li + li'))
    if (list.length && !nested && !list.some(isPicker) && list.filter(isControl).length * 2 < list.length) {
      const rows = list.map((k) => (getComputedStyle(k).display === 'grid' ? [...k.children].filter(seen).map(words) : blocks(k))).filter((r) => r.some(Boolean))
      if (rows.length && rows.some((r) => r.length > 1 || r[0].length > 12)) {
        const top = kids[0] !== list[0] ? kids[0] : list[0].parentElement?.previousElementSibling
        const heads = top && getComputedStyle(top).display === 'grid' && seen(top) ? [...top.children].map((k) => tidy(k.textContent ?? '')) : []
        out.push({ at: e, t: { title: titleOf(e, root), headers: heads.length === rows[0].length ? heads : [], rows } })
        return
      }
    }
    for (const k of kids) walk(k)
  }
  walk(root)
  return out
}

export function readPage(root: Element): PageTable[] {
  const tables = [...root.querySelectorAll('table')].filter((t) => counts(t) && !t.closest('[data-no-export]') && !t.parentElement?.closest('table'))
  const found = [...tables.map((at) => ({ at: at as Element, t: readTable(at, root) })), ...readLists(root, tables)]
  return found.filter((x): x is { at: Element; t: PageTable } => !!x.t && x.t.rows.length > 0)
    .sort((a, b) => (a.at.compareDocumentPosition(b.at) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1)).map((x) => x.t)
}

const shownText = (e: Element) => tidy(blocks(e).join(' '))
/** What to press is for the screen, not for the file. */
const noHowTo = (t: string) => t.split(/(?<=\.)\s+/).filter((x) => !/^(click|tap|press|pick|choose)\b/i.test(x)).join(' ')
const dayWords = (v: string) => v.replace(/^(\d{4})-(\d\d)-(\d\d)$/, '$3/$2/$1')
const named = (e: Element) => tidy(e.getAttribute('aria-label') ?? e.closest('label')?.firstChild?.textContent ?? '')
/** A control of one row, or of a pop-up, says nothing about the whole list. */
const IN_ROW = 'table,li,form,dialog,[role=dialog],[data-no-export],[data-export-note]'
/**
 * Change 21: what the page is about, for the lines under the title of a file: the page's own line, the period, the tab, and the filters and search in use.
 * A period picker carries its period in `data-export-note`, as the buttons alone ("Month") do not say which one.
 */
export function pageNotes(root: Element, head?: Element | null): string[] {
  const at = (q: string) => [...new Set([...(head && !root.contains(head) ? head.querySelectorAll(q) : []), ...root.querySelectorAll(q)])].filter((e) => seen(e))
  const free = (q: string) => at(q).filter((e) => !e.closest(IN_ROW))
  const sub = [...(head?.querySelectorAll('p') ?? [])].filter((e) => seen(e) && !e.closest('[data-no-export]')).map((e) => noHowTo(shownText(e))).find(Boolean)
  const period = at('[data-export-note]').map((e) => tidy(e.getAttribute('data-export-note') ?? ''))
  const tabs = free('[role=tab][aria-selected=true],button[aria-current=page]').map(shownText)
  const picked = free('button[aria-pressed=true],[role=radio][aria-checked=true]').map(shownText).filter((x) => x && x.length < 40)
  const selects = free('select').flatMap((e) => { const x = e as HTMLSelectElement, v = tidy(x.selectedOptions[0]?.textContent ?? ''); return v && (x.selectedIndex > 0 || /\bFY\b|\b20\d\d\b/.test(v)) ? [named(x) ? `${named(x)}: ${v}` : v] : [] })
  const typed = free('input').flatMap((e) => { const x = e as HTMLInputElement; if (!x.value.trim() || /^(checkbox|radio|file|hidden|password|button|submit)$/.test(x.type)) return []
    const label = named(x) || tidy(x.placeholder), v = dayWords(x.value.trim()); return [x.type === 'search' || /search|find/i.test(label) ? `Search: ${v}` : label ? `${label}: ${v}` : v] })
  const used = [...new Set([...tabs, ...picked, ...selects, ...typed])].filter(Boolean)
  return [...new Set([sub ?? '', ...period, used.length ? `Shown: ${used.join(' · ')}` : ''])].filter(Boolean).map((x) => (x.length > 220 ? `${x.slice(0, 217)}…` : x))
}
/** A line with an amount or a profit in it stays off a file of someone who may not export those. */
export const cutNotes = (notes: string[], may: { amount: boolean; profit: boolean }) => notes.filter((n) => (may.amount || !MONEY.test(n)) && (may.profit || !isMoneyHeader(n)))

const MONEY = /₹|\bINR\b|\bUSD\b|\bEUR\b|\bRs\.?\s?\d|\$\s?\d/i
/** The same money rules as every other export: without the Accounts tick no amount leaves, without the profit tick no margin, rebate or profit; also where a list has no column heading to go by. */
export function cutPageMoney(tables: PageTable[], may: { amount: boolean; profit: boolean }): PageTable[] {
  if (may.amount && may.profit) return tables
  const badHead = (h: string) => (isMoneyHeader(h) ? !may.profit : isMoneyColumn(h) && !may.amount)
  const badCell = (v: string) => (!may.amount && MONEY.test(v)) || (!may.profit && isMoneyHeader(v))
  return tables.flatMap((t) => {
    if (!may.profit && isMoneyHeader(t.title)) return []
    const keep = t.headers.map((h) => !badHead(h))
    const cut = (r: string[]) => r.flatMap((v, i) => (keep[i] === false ? [] : [badCell(v) ? '' : v]))
    // a list without headings: a line about profit goes whole, its figure stands beside the word
    const rows = (t.headers.some(Boolean) ? t.rows : t.rows.filter((r) => may.profit || !r.some(isMoneyHeader))).map(cut).filter((r) => r.some(Boolean))
    return rows.length ? [{ ...t, headers: t.headers.filter((_, i) => keep[i]), rows, total: t.total && cut(t.total) }] : []
  })
}

export interface PageRows { cols: { label: string; group: string }[]; rows: string[][]; rowKinds: ('row' | 'band' | 'total' | 'head')[]; repeatHead: boolean; spans: [number, number][] }
/** One table gives a plain sheet; several stand under each other, each with its name and its own headings. */
export function joinTables(tables: PageTable[]): PageRows {
  const n = Math.max(1, ...tables.map((t) => Math.max(t.headers.length, ...t.rows.map((r) => r.length))))
  const wide = (r: string[]) => Array.from({ length: n }, (_, i) => r[i] ?? '')
  const rows: string[][] = [], rowKinds: PageRows['rowKinds'] = [], spans: [number, number][] = []
  const one = tables.length === 1 && tables[0].headers.some(Boolean)
  let last = ''
  for (const t of tables) {
    const from = rows.length
    if (!one) {
      if (t.title && t.title !== last) { rows.push(wide([t.title])); rowKinds.push('band'); last = t.title }
      if (t.headers.some(Boolean)) { rows.push(wide(t.headers)); rowKinds.push('head') }
    }
    for (const r of t.rows) { rows.push(wide(r)); rowKinds.push('row') }
    if (t.total) { rows.push(wide(t.total)); rowKinds.push('total') }
    spans.push([from, rows.length])
  }
  return { cols: wide(one ? tables[0].headers : []).map((label) => ({ label, group: '' })), rows, rowKinds, repeatHead: !one, spans }
}
