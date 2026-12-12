import { Ship, LogOut } from 'lucide-react'
import { useAuthStore, type AppUser } from '../../../store/useAuthStore'
import { useUiStore } from '../../../store/useUiStore'
import { PortalTermsGate } from '../../../components/portal/PortalTermsGate'
import type { PortalMe } from './klPortal'
import { CustomerPortal } from './CustomerPortal'
import { AgentPortal } from './AgentPortal'

/** The Kinetic Line portal shell (P01 to P04): one header, then the customer or the agent portal by who signed in. */
export function KlPortal({ user, me }: { user: AppUser; me: PortalMe }) {
  const { signOut } = useAuthStore()
  const { theme, setTheme } = useUiStore()
  const sub = me.kind === 'agent' ? 'Agent portal' : 'Customer portal'
  return (
    <div className="min-h-screen bg-bg" data-testid="kl-portal">
      <PortalTermsGate />
      <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-border bg-surface px-4 lg:px-8">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-btn bg-accent-tint text-accent"><Ship size={17} strokeWidth={2.2} /></div>
          <div className="leading-tight">
            <p className="text-fs-body font-bold tracking-wide text-text">Kinetic Line</p>
            <p className="text-fs-caption text-text-muted">{sub}</p>
          </div>
        </div>
        <div className="ml-auto flex items-center gap-3">
          <div className="flex rounded-btn border border-border bg-surface p-0.5">
            {(['light', 'dark'] as const).map((t) => (
              <button key={t} onClick={() => setTheme(t)} aria-pressed={theme === t}
                className={`rounded-btn px-2.5 py-1 text-fs-caption font-medium capitalize ${theme === t ? 'bg-accent text-white' : 'text-text-2 hover:bg-surface-head'}`}>{t}</button>
            ))}
          </div>
          <div className="hidden text-right leading-tight sm:block">
            <p className="text-fs-body font-semibold text-text">{user.name}</p>
            <p className="text-fs-caption text-text-muted">{(me.kind === 'agent' ? me.agentName : me.partyName) ?? user.email}</p>
          </div>
          <button onClick={signOut} className="flex items-center gap-1.5 rounded-btn border border-border bg-surface px-3 py-1.5 text-fs-caption font-medium text-text-2 hover:bg-surface-head">
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </header>
      <main className="mx-auto w-full max-w-content px-4 py-6 lg:px-8">
        {me.kind === 'agent' ? <AgentPortal me={me} /> : <CustomerPortal me={me} userId={user.id} />}
      </main>
    </div>
  )
}
