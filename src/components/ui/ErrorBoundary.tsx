import { Component, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'
import { reportRenderError } from '../../lib/errorTracking'
import { reportThisError, useReport } from './reportStore'
import { ScreenNotLoaded, checkVersion, isChunkError } from '../../lib/appVersion'

interface Props {
  /** Shown in the card and in the error log, e.g. "Booking tab: shipment". */
  where: string
  /** When this changes (a different tab, a different record) the boundary clears and tries again. */
  resetKey?: string
  children: ReactNode
}
interface State {
  error: Error | null
  key?: string
}

/**
 * One tab, or the whole screen, failing to draw must not blank the page. The failure is caught here, shown as a card
 * with the error text and a Reload button, and written to the error log (Users & Roles > Errors).
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, key: this.props.resetKey }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  static getDerivedStateFromProps(props: Props, state: State): Partial<State> | null {
    return props.resetKey !== state.key ? { error: null, key: props.resetKey } : null
  }

  componentDidCatch(error: Error) {
    // A new version replaced this screen's file: the card below says so. Only a file missing without a new version is a fault.
    if (isChunkError(error)) { void checkVersion().then((newer) => { if (!newer && navigator.onLine) reportRenderError(error, this.props.where) }); return }
    reportRenderError(error, this.props.where)
  }

  render() {
    if (!this.state.error) return this.props.children
    if (isChunkError(this.state.error)) return <ScreenNotLoaded />
    return (
      <div role="alert" className="rounded-card border border-accent-coral/40 bg-accent-coral/5 p-5">
        <p className="flex items-center gap-2 text-sm font-semibold text-heading">
          <AlertTriangle size={16} className="text-accent-coral" /> This tab failed to load
        </p>
        <p className="mt-2 break-words font-mono text-xs text-body">{this.state.error.message}</p>
        <p className="mt-1 text-xs text-muted">The rest of the page still works. The error has been recorded.</p>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="mt-3 rounded-btn border border-line bg-surface px-3 py-1.5 text-xs font-medium text-heading hover:bg-surface-2"
        >
          Reload
        </button>
        {useReport.getState().ready && (
          <button type="button" onClick={() => reportThisError(`${this.props.where}: ${this.state.error?.message ?? ''}`)} data-testid="boundary-report"
            className="ml-2 mt-3 rounded-btn border border-line bg-surface px-3 py-1.5 text-xs font-medium text-heading hover:bg-surface-2">Send this to Ameya</button>
        )}
      </div>
    )
  }
}
