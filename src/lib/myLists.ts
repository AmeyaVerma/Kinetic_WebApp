import { supabase } from './supabaseClient'
import { readAll } from './readAll'
import type { SheetCustomer } from './myListSheets'
import { byName } from './trackerDirectory'
import type { Shipper } from './whoToCall'

/**
 * The lists on My page (SQL 4045). They belong to the person, not to a company: the same at RKS, Kinetic and Fedrex.
 * Two people can keep one set (SQL 4053): calls, texts, next call and remarks stay each person's own.
 */
export type MyList = { id: string; section: 'Sales' | 'Tracker'; name: string; colour: number; pos: number; columns: string[] | null; own_columns: ('' | 'remark' | 'private')[]; file_name: string | null; heading: string | null }
export type Person = { name: string; designation: string; phone: string; email: string; state: string }
/** What the Excel said beside the known columns (product, source, last meeting...). */
export type Detail = { label: string; value: string }
export type Customer = { id: string; list_id: string; company: string; people: Person[]; offices: string[]; details: Detail[]; lanes: string[]; last_called: string | null; last_texted: string | null; last_remark: string | null; next_call: string | null }
export type Kind = 'Call' | 'Text' | 'Note'
export type Shared = { name: string; reads_mine: boolean; i_read: boolean }
/** The other person's remarks, by customer: the words only. */
export type Theirs = Record<string, { name: string; body: string }[]>
export type Remark = { id: string; customer_id: string; kind: Kind; on_date: string; body: string; created_at: string }
export type Row = { id: string; pos: number; cells: string[]; theirs?: Record<string, string> | null }

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
export const daysSince = (d: string) => Math.round((Date.parse(today()) - Date.parse(d)) / 86400000)
/** "today", "yesterday", "12 days ago" */
export const ago = (d: string) => { const n = daysSince(d); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago` }
export const callDue = (c: Customer) => !!c.next_call && c.next_call <= today()
export const quiet = (c: Customer) => !c.last_called || daysSince(c.last_called) > 30

const LIST = 'id,section,name,colour,pos,columns,own_columns,file_name,heading'
const CUST = 'id,list_id,company,people,offices,details,lanes,mine:my_list_mine(last_called,last_texted,last_remark,next_call)'
const stamp = () => new Date().toISOString()
type E = { error: { message: string } | null }
const why = (r: E) => r.error?.message ?? null

export const loadLists = () => readAll<MyList>((a, b) => supabase.from('my_lists').select(LIST).is('deleted_at', null).order('pos').order('id').range(a, b))
type Mine = Pick<Customer, 'last_called' | 'last_texted' | 'last_remark' | 'next_call'>
export async function loadCustomers() {
  const r = await readAll<Omit<Customer, keyof Mine> & { mine: Mine[] }>((a, b) => supabase.from('my_list_customers').select(CUST).is('deleted_at', null).order('company').order('id').range(a, b))
  return { error: r.error, data: r.data.map(({ mine, ...c }): Customer => ({ ...c, ...(mine[0] ?? { last_called: null, last_texted: null, last_remark: null, next_call: null }) })).sort((a, b) => byName(a.company, b.company)) }
}
export const loadShared = async () => ((await supabase.rpc('my_list_shared_with')).data ?? []) as Shared[]
export const loadTheirs = async (customer: string | null = null) => ((await supabase.rpc('my_list_their_remarks', { p_customer: customer })).data ?? {}) as Theirs
/** Who ships with the open company, and when (SQL 4077, Admins only). Empty where it cannot be read: the lists work without it. */
export const loadShippers = async () => ((await supabase.rpc('who_to_call')).data ?? []) as Shipper[]
export const loadRemarks = (id: string) => readAll<Remark>((a, b) => supabase.from('my_list_remarks').select('id,customer_id,kind,on_date,body,created_at').eq('customer_id', id).order('on_date', { ascending: false }).order('created_at', { ascending: false }).range(a, b))
export const loadRows = (id: string) => readAll<Row>((a, b) => supabase.rpc('my_list_sheet', { p_list: id }).range(a, b))

export async function addList(section: 'Sales' | 'Tracker', name: string, colour: number, pos: number) {
  const r = await supabase.from('my_lists').insert({ section, name: name.trim(), colour, pos, ...(section === 'Tracker' ? { columns: ['Column 1', 'Column 2', 'Column 3'] } : {}) }).select(LIST).single()
  return { list: r.data as MyList | null, error: why(r) }
}
export const saveList = async (id: string, p: Partial<Pick<MyList, 'name' | 'colour'>>) => why(await supabase.from('my_lists').update({ ...p, updated_at: stamp() }).eq('id', id))
/** Taken off the page, kept in the database: Undo brings it back. */
export const hide = async (table: 'my_lists' | 'my_list_customers', id: string, gone = true) => why(await supabase.from(table).update({ deleted_at: gone ? stamp() : null }).eq('id', id))

/** Column i named again, or a new one at the end. */
export async function saveColumn(id: string, i: number, name: string) {
  const bad = why(await supabase.rpc('my_list_column_save', { p_list: id, p_col: i, p_name: name }))
  if (bad) return { list: null, error: bad }
  const r = await supabase.from('my_lists').select(LIST).eq('id', id).single()
  return { list: r.data as MyList | null, error: why(r) }
}

export type CustomerForm = { company: string; people: Person[]; offices: string[]; details: Detail[]; lanes: string[]; next_call: string; last_called: string; remark: string; list_id: string }
export const addCustomer = async (f: CustomerForm) => { const r = await supabase.rpc('my_list_add_customer', { p_list: f.list_id, p: { ...f, list_id: undefined } }); return { id: r.data as string | null, error: why(r) } }
export const setNextCall = async (id: string, next: string | null) => why(await supabase.from('my_list_mine').upsert({ customer_id: id, next_call: next || null }, { onConflict: 'customer_id,user_id' }))
export const saveCustomer = async (id: string, f: CustomerForm) => why(await supabase.from('my_list_customers').update({ company: f.company.trim(), people: f.people, offices: f.offices, details: f.details, lanes: f.lanes, list_id: f.list_id, updated_at: stamp() }).eq('id', id)) ?? (await setNextCall(id, f.next_call))
export async function addRemark(id: string, kind: Kind, on: string, body: string, next: string | null) {
  const bad = why(await supabase.from('my_list_remarks').insert({ customer_id: id, kind, on_date: on, body: body.trim() }))
  return bad ?? (await setNextCall(id, next))
}
export const dropRemark = async (id: string) => why(await supabase.from('my_list_remarks').delete().eq('id', id))

export const importSheet = async (file: string, s: { name: string; heading: string; columns: string[]; rows: string[][] }) => { const r = await supabase.rpc('my_list_import_sheet', { p_name: s.name, p_file: file, p_heading: s.heading, p_columns: s.columns, p_rows: s.rows }); return { id: r.data as string | null, error: why(r) } }
export const importCustomers = async (file: string, name: string, c: SheetCustomer[]) => { const r = await supabase.rpc('my_list_import_customers', { p_name: name, p_file: file, p_customers: c }); return { id: r.data as string | null, error: why(r) } }
export const saveCell = async (id: string, col: number, value: string) => why(await supabase.rpc('my_list_cell_save', { p_row: id, p_col: col, p_value: value }))
export const addRow = async (list: string, pos: number, cells: string[]) => { const r = await supabase.from('my_list_rows').insert({ list_id: list, pos, cells }).select('id,pos,cells').single(); return { row: r.data as Row | null, error: why(r) } }
export const dropRow = async (id: string) => why(await supabase.from('my_list_rows').delete().eq('id', id))
