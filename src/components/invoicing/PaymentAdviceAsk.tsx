import { Button } from '../ui/Button'

/** F105: a bank's payment advice was picked where the TDS declaration goes. Asked once; the person decides. */
export function PaymentAdviceAsk({ file, busy, onAdvice, onTds, onCancel }: { file: File; busy?: boolean; onAdvice?: () => void; onTds: () => void; onCancel: () => void }) {
  return (
    <div role="alertdialog" aria-label="Is this the TDS declaration?" className="rounded-btn border border-line bg-surface px-3 py-2.5 text-xs text-body" data-testid="advice-ask">
      <p className="break-words"><b className="text-heading">{file.name}</b> looks like a payment advice from the bank, not a TDS declaration (Form 16A).{onAdvice ? '' : ' Attach it with the payment instead.'}</p>
      <div className="mt-2 flex flex-wrap gap-2">
        {onAdvice && <Button size="sm" className="max-sm:min-h-10" disabled={busy} onClick={onAdvice}>File as payment advice</Button>}
        <Button size="sm" className="max-sm:min-h-10" variant="secondary" disabled={busy} onClick={onTds}>It is the TDS declaration</Button>
        <Button size="sm" className="max-sm:min-h-10" variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}
