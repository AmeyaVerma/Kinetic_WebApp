import { useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuthStore } from '../../store/useAuthStore'
import { useMyKyc } from '../../lib/staffKyc'

const todayKey = () => new Date().toISOString().slice(0, 10)

/**
 * Siddharth 35: a non-blocking banner that asks an RKS staff member for their KYC upload until it is done. "Later" hides it for the
 * rest of the day on this device; the daily reminder in the warning icon stays until the documents are uploaded.
 */
export function KycBanner() {
  const kyc = useMyKyc()
  const uid = useAuthStore((s) => s.session?.user.id ?? '')
  const { pathname } = useLocation()
  const store = `kyc-banner-later:${uid}`
  const [later, setLater] = useState(() => { try { return localStorage.getItem(store) === todayKey() } catch { return false } })
  if (!kyc.needs || later || pathname === '/my-kyc') return null
  const hide = () => { try { localStorage.setItem(store, todayKey()) } catch { /* private mode */ } setLater(true) }
  return (
    <div role="status" className="flex flex-wrap items-center justify-center gap-3 border-b border-line bg-was px-4 py-2 text-center text-fs-table font-medium text-wa" data-testid="kyc-banner">
      <span>{kyc.status === 'Rejected' ? `An Admin returned your KYC${kyc.reason ? `: ${kyc.reason}` : ''}. Upload the corrected documents when you can.` : 'Your KYC is not uploaded yet. Upload your PAN, Aadhaar and the other documents when you can. You can keep working meanwhile.'}</span>
      <Link to="/my-kyc" className="rounded-btn border border-current px-2 py-0.5 font-semibold hover:bg-surface">Upload now</Link>
      <button type="button" onClick={hide} className="text-[12px] underline-offset-2 hover:underline">Later</button>
    </div>
  )
}
