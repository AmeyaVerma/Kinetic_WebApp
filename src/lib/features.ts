import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { assertActiveCompany, useAuthStore } from '../store/useAuthStore'
import { companyKindFrom } from './company'
import { supabase } from './supabaseClient'

/**
 * The company switches (SQL 3620). One name per feature, asked the same way on screen and in the database:
 *   screen    useFeature('salary')  or, outside a component, featureOn('salary')
 *   database  feature_on(tenant, 'salary')
 * RKS has every feature. Another company has it while its row in kl_settings says true, so a new company needs only its own rows.
 * The answer is false until the database has given it, and stays false when the database does not know the switches yet, so a screen
 * never opens before its database part. RKS is known from the company itself and waits for nothing.
 */
export const FEATURE_KEYS = [
  // system
  'salary', 'report_problem', 'mail_needs_sender', 'credit_limit_off', 'comment_tick', 'portal_money_roles',
  // money
  'nv_profit', 'freight_profit', 'finance_nvocc', 'owed_one_figure', 'unbilled_one_list', 'rates_missing', 'freight_soa', 'money_screens', 'customer_summary_nvocc', 'enquiry_calls',
  // payments and papers
  'purchase_once', 'bank_nvocc', 'payment_checks', 'cash_limit', 'no_bank_line', 'money_history', 'issued_copy', 'payment_step', 'notes_like_rks', 'nv_bill_types', 'freight_certificate', 'file_rules', 'bl_check',
  // bookings
  'booking_top', 'nv_booking_top', 'nv_glance', 'pass_to', 'next_move', 'alerts_by_job', 'booking_lists', 'sailing_dates', 'nv_history', 'hide_records', 'booking_small', 'hold_reasons', 'invoicing_tab_tick', 'done_motion',
  // home and menus
  'my_work', 'delivery_orders', 'one_home', 'md_view', 'menu_fit', 'everything', 'search_more',
  // off until the owner says yes, or until a connection exists
  'nv_freight_certificate', 'nv_icd_no_cfs', 'zoho_open_list',
  // our signature on an approved House BL (SQL 3720)
  'bl_auto_sign',
  // BL approvals like the invoice approvals, and the customer's SI beside the BL (SQL 3740, 3741)
  'bl_approval_screen', 'bl_si_compare',
  // SQL 3810, turned on by 3830
  'portal_rules',
  // the agent portal, turned on by 3850
  'agent_portal',
] as const
export type FeatureKey = (typeof FEATURE_KEYS)[number]
export const isFeatureKey = (k: string): k is FeatureKey => (FEATURE_KEYS as readonly string[]).includes(k)

type Known = { who: string; keys: ReadonlySet<string> } | null
const useKnown = create<{ known: Known }>(() => ({ known: null }))

const openCompany = () => { const s = useAuthStore.getState(); return s.companies.find((c) => c.id === s.activeCompanyId) }
/** The person and the company an answer belongs to; an answer for anyone else is never used. */
/** A customer's or agent's login opens no company here: the database knows which one it belongs to, and answers for that one. */
const portalOf = (s: ReturnType<typeof useAuthStore.getState>) => !s.activeCompanyId && (s.profile?.role === 'customer' || s.profile?.role === 'agent')
const whoOf = (s: ReturnType<typeof useAuthStore.getState>) => (s.session && s.activeCompanyId ? `${s.session.user.id}|${s.activeCompanyId}` : s.session && portalOf(s) ? `${s.session.user.id}|portal` : '')
const on = (k: FeatureKey, s: ReturnType<typeof useAuthStore.getState>, known: Known) =>
  companyKindFrom(s.companies.find((c) => c.id === s.activeCompanyId)) === 'rks' || (!!known && known.who === whoOf(s) && known.keys.has(k))

const WAIT = [0, 2_000, 10_000, 60_000]
let asking = ''
async function read(who: string) {
  if (!who || asking === who || useKnown.getState().known?.who === who) return
  const c = openCompany(), portal = who.endsWith('|portal')
  if (!portal && (!c || companyKindFrom(c) === 'rks')) return
  asking = who
  try {
    for (const ms of WAIT) {
      if (ms) await new Promise((r) => setTimeout(r, ms))
      if (whoOf(useAuthStore.getState()) !== who) return
      const { data, error } = await supabase.rpc('my_features')
      if (whoOf(useAuthStore.getState()) !== who) return
      if (error?.code === 'PGRST202') return // the database does not have the switches yet: everything stays off
      if (error || !Array.isArray(data)) continue
      // "*" is RKS's answer: another tab moved the saved company. Put it back and ask again.
      if (data.includes('*') && portal) { useKnown.setState({ known: { who, keys: new Set(FEATURE_KEYS) } }); return }
      if (data.includes('*')) { await assertActiveCompany().catch(() => undefined); continue }
      useKnown.setState({ known: { who, keys: new Set(data as string[]) } })
      return
    }
  } finally { if (asking === who) asking = '' }
}
/** Asks for the open company's switches as soon as a company is open (main.tsx), so most screens have the answer when they draw. */
export function startFeatures() {
  let last = ''
  const look = (s: ReturnType<typeof useAuthStore.getState>) => { const who = whoOf(s); if (who === last) return; last = who; void read(who) }
  look(useAuthStore.getState())
  return useAuthStore.subscribe(look)
}

/** Is this feature on for the open company? For components: the screen follows by itself when the answer comes. */
export function useFeature(key: FeatureKey): boolean {
  const known = useKnown((s) => s.known), who = useAuthStore(whoOf)
  useEffect(() => { void read(who) }, [who])
  return useAuthStore((s) => on(key, s, known))
}
/** Are the open company's switches read yet? A Home that looks quite different with a switch waits for this, at most 4 seconds, so nobody sees the old one flash by. */
export function useFeaturesRead(): boolean {
  const known = useKnown((s) => s.known), who = useAuthStore(whoOf)
  const rks = useAuthStore((s) => companyKindFrom(s.companies.find((c) => c.id === s.activeCompanyId)) === 'rks')
  const [late, setLate] = useState('')
  useEffect(() => { const t = setTimeout(() => setLate(who), 4_000); return () => clearTimeout(t) }, [who])
  return rks || (!!known && known.who === who) || late === who
}
/** The same question for plain functions. */
export const featureOn = (key: FeatureKey): boolean => on(key, useAuthStore.getState(), useKnown.getState().known)
