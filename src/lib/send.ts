/** E1.7 Send: the message template and the WhatsApp link. Nothing here sends anything: a person always presses Send in their own mail or WhatsApp. */
export const EMAIL_SENDER_READY = false // email stays OFF until the sender is set (Siddharth's email); flip with the sender, not before

export interface SendTemplate { subject: string; body: string }

/** `attached` false: nothing is promised as attached (a booking has no PDF of its own). */
export function sendTemplate(kind: string, ref: string, company: string, customer?: string | null, attached = true): SendTemplate {
  const hello = customer ? `Dear ${customer},` : 'Dear Sir or Madam,'
  return {
    subject: `${kind} ${ref} from ${company}`,
    body: `${hello}\n\n${attached ? `Please find the ${kind} ${ref} attached.\n\nKindly acknowledge receipt. For` : `This is about your ${kind.toLowerCase()} ${ref}. For`} any question, reply to this message.\n\nRegards,\n${company}`,
  }
}

/** Digits only, with the country code. Returns null when there is no usable number. */
export function whatsappLink(phone: string | null | undefined, text: string): string | null {
  const digits = String(phone ?? '').replace(/\D/g, '')
  if (digits.length < 8) return null
  return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`
}

export const splitContacts = (s: string): string[] => s.split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean)

/** Change 8: the message with the "Approved by system" line as its last line (once). */
export function withCheckLine(body: string, line: string | null): string {
  if (!line || body.includes(line)) return body
  return `${body.trimEnd()}\n\n${line}`
}
