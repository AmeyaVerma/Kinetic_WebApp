import { supabase } from './supabaseClient'
import { readAll } from './readAll'

/** Everybody's own lists on My page (SQL 4045). They belong to the person, not to a company: the same at RKS, Kinetic and Fedrex. */
export type MyList = { id: string; section: 'Sales' | 'Tracker'; name: string; colour: number; pos: number; columns: string[] | null; file_name: string | null; heading: string | null }
export type Customer = { id: string; list_id: string; company: string; person: string | null; phone: string | null; email: string | null; lanes: string[]; last_called: string | null; last_remark: string | null; next_call: string | null }
export type Remark = { id: string; customer_id: string; kind: 'Call' | 'Note'; on_date: string; body: string; created_at: string }
export type Row = { id: string; pos: number; cells: string[] }

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
export const daysSince = (d: string) => Math.round((Date.parse(today()) - Date.parse(d)) / 86400000)
/** "today", "yesterday", "12 days ago" */
export const ago = (d: string) => { const n = daysSince(d); return n <= 0 ? 'today' : n === 1 ? 'yesterday' : `${n} days ago` }
export const callDue = (c: Customer) => !!c.next_call && c.next_call <= today()
export const quiet = (c: Customer) => !c.last_called || daysSince(c.last_called) > 30

const LIST = 'id,section,name,colour,pos,columns,file_name,heading'
const CUST = 'id,list_id,company,person,phone,email,lanes,last_called,last_remark,next_call'
const stamp = () => new Date().toISOString()
type E = { error: { message: string } | null }
const why = (r: E) => r.error?.message ?? null

export const loadLists = () => readAll<MyList>((a, b) => supabase.from('my_lists').select(LIST).is('deleted_at', null).order('pos').order('id').range(a, b))
export const loadCustomers = () => readAll<Customer>((a, b) => supabase.from('my_list_customers').select(CUST).is('deleted_at', null).order('company').order('id').range(a, b))
export const loadRemarks = (id: string) => readAll<Remark>((a, b) => supabase.from('my_list_remarks').select('id,customer_id,kind,on_date,body,created_at').eq('customer_id', id).order('on_date', { ascending: false }).order('created_at', { ascending: false }).range(a, b))
export const loadRows = (id: string) => readAll<Row>((a, b) => supabase.from('my_list_rows').select('id,pos,cells').eq('list_id', id).order('pos').order('id').range(a, b))

export async function addList(section: 'Sales' | 'Tracker', name: string, colour: number, pos: number) {
  const r = await supabase.from('my_lists').insert({ section, name: name.trim(), colour, pos, ...(section === 'Tracker' ? { columns: ['Column 1', 'Column 2', 'Column 3'] } : {}) }).select(LIST).single()
  return { list: r.data as MyList | null, error: why(r) }
}
export const saveList = async (id: string, p: Partial<Pick<MyList, 'name' | 'colour' | 'columns'>>) => why(await supabase.from('my_lists').update({ ...p, updated_at: stamp() }).eq('id', id))
/** Taken off the page, kept in the database: Undo brings it back. */
export const hide = async (table: 'my_lists' | 'my_list_customers', id: string, gone = true) => why(await supabase.from(table).update({ deleted_at: gone ? stamp() : null }).eq('id', id))

export type CustomerForm = { company: string; person: string; phone: string; email: string; lanes: string[]; next_call: string; last_called: string; remark: string; list_id: string }
export const addCustomer = async (f: CustomerForm) => { const r = await supabase.rpc('my_list_add_customer', { p_list: f.list_id, p: { ...f, list_id: undefined } }); return { id: r.data as string | null, error: why(r) } }
export const saveCustomer = async (id: string, f: CustomerForm) => why(await supabase.from('my_list_customers').update({ company: f.company.trim(), person: f.person.trim() || null, phone: f.phone.trim() || null, email: f.email.trim() || null, lanes: f.lanes, next_call: f.next_call || null, list_id: f.list_id, updated_at: stamp() }).eq('id', id))
export async function addRemark(id: string, kind: 'Call' | 'Note', on: string, body: string, next: string | null) {
  const bad = why(await supabase.from('my_list_remarks').insert({ customer_id: id, kind, on_date: on, body: body.trim() }))
  return bad ?? why(await supabase.from('my_list_customers').update({ next_call: next || null }).eq('id', id))
}
export const dropRemark = async (id: string) => why(await supabase.from('my_list_remarks').delete().eq('id', id))

export const importSheet = async (file: string, s: { name: string; heading: string; columns: string[]; rows: string[][] }) => { const r = await supabase.rpc('my_list_import_sheet', { p_name: s.name, p_file: file, p_heading: s.heading, p_columns: s.columns, p_rows: s.rows }); return { id: r.data as string | null, error: why(r) } }
export const saveRow = async (id: string, cells: string[]) => why(await supabase.from('my_list_rows').update({ cells }).eq('id', id))
export const addRow = async (list: string, pos: number, cells: string[]) => { const r = await supabase.from('my_list_rows').insert({ list_id: list, pos, cells }).select('id,pos,cells').single(); return { row: r.data as Row | null, error: why(r) } }
export const dropRow = async (id: string) => why(await supabase.from('my_list_rows').delete().eq('id', id))
