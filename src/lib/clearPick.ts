import type { KeyboardEvent } from 'react'

/** Backspace in an empty search box clears the chosen value. Returns true when it did. */
export function backspaceClears(e: KeyboardEvent<HTMLInputElement>, query: string, hasValue: boolean, onClear?: () => void): boolean {
  if (e.key !== 'Backspace' || !onClear || !hasValue || query !== '') return false
  e.preventDefault()
  onClear()
  return true
}
