import { Phone } from 'lucide-react'

/** F195: a phone icon that calls the saved number. Nothing shows when there is none. */
export function CallLink({ phone, name }: { phone: string | null | undefined; name: string }) {
  const no = (phone ?? '').trim()
  if (no.replace(/\D/g, '').length < 6) return null
  return (
    <a href={`tel:${no.split(/[,/;]/)[0].replace(/[^\d+]/g, '')}`} title={`Call ${name}: ${no}`} aria-label={`Call ${name} on ${no}`} data-testid="call-link"
      className="-my-2 inline-flex h-10 w-10 items-center justify-center rounded-full align-middle text-link hover:bg-surface-2 md:h-7 md:w-7"><Phone size={14} aria-hidden="true" /></a>
  )
}
