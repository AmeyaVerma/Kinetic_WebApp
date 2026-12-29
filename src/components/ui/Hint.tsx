/** One short amber line under a box: something looks wrong, nothing is stopped. */
export function Hint({ text }: { text: string | null | undefined }) {
  return text ? <span role="status" data-testid="typed-hint" className="mt-1 block text-[12px] font-medium leading-snug text-[color:var(--note-amber)]">{text}</span> : null
}
