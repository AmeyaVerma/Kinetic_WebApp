import { passwordScore } from '../../lib/password'

/** The strength meter under a new-password field (Launch kit C): four bars and a word. */
export function PasswordMeter({ value }: { value: string }) {
  const { score, label } = passwordScore(value)
  const colours = ['#E5E7EB', '#EF4444', '#F59E0B', '#10B981', '#059669']
  if (!value) return <p className="mt-1.5 text-[11px] text-muted">At least 10 characters.</p>
  return (
    <div className="mt-1.5" aria-live="polite">
      <div className="flex gap-1">{[1, 2, 3, 4].map((i) => <span key={i} className="h-1.5 flex-1 rounded-full transition-colors duration-200" style={{ background: i <= score ? colours[score] : '#E5E7EB' }} />)}</div>
      <p className="mt-1 text-[11px] text-muted">{label}</p>
    </div>
  )
}
