import { useEffect, useRef, type RefObject } from 'react'
import { fillCard, flipWord, flowStage, melt, stackBoxes } from '../../lib/touches'
import { justFull, putRight } from '../../lib/touchRules'

/** The hooks of lib/touches.ts. None plays on opening: the first value that is known is only remembered. `of` names the record, so going to another one plays nothing. */

/** 7: rows marked data-cmp-field that were wrong and are right now. `bad` null: not known (still being read). */
export function useMelts(box: RefObject<HTMLElement | null>, bad: string[] | null | undefined, of = '') {
  const was = useRef<{ of: string; bad: string[] } | null>(null)
  const key = bad ? bad.join('|') : null
  useEffect(() => {
    if (!bad) return
    for (const k of putRight(was.current?.of === of ? was.current.bad : null, bad)) melt(box.current?.querySelector(`[data-cmp-field="${CSS.escape(k)}"]`) ?? box.current)
    was.current = { of, bad }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, of])
}

/** 13: the last one came in. */
export function useFull(box: RefObject<HTMLElement | null>, n: { done: number; of: number } | null, words: string, of = '') {
  const was = useRef<{ of: string; n: { done: number; of: number } } | null>(null)
  const done = n?.done, all = n?.of
  useEffect(() => {
    if (!n) return
    if (justFull(was.current?.of === of ? was.current.n : null, n)) fillCard(box.current, words)
    was.current = { of, n }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done, all, of])
}

/** 5: a row of stages, each marked data-stage. */
export function useStageFlow(box: RefObject<HTMLElement | null>, at: number | null | undefined, of = '') {
  const was = useRef<{ of: string; at: number } | null>(null)
  useEffect(() => {
    if (at === null || at === undefined) return
    const w = was.current
    was.current = { of, at }
    if (!w || w.of !== of || at <= w.at) return
    const s = box.current?.querySelectorAll('[data-stage]')
    if (s) flowStage(s[Math.max(0, w.at)], s[Math.min(at, s.length - 1)])
  }, [at, of, box])
}

/** A word that turns over when it changes. */
export function useFlip(el: RefObject<HTMLElement | null>, word: string | null | undefined, of = '') {
  const was = useRef<{ of: string; word: string } | null>(null)
  useEffect(() => {
    if (!word) return
    if (was.current && was.current.of === of && was.current.word !== word) flipWord(el.current)
    was.current = { of, word }
  }, [word, of, el])
}

/** 11: the number of containers went up. */
export function useStack(anchor: RefObject<HTMLElement | null>, n: number, on = true) {
  const was = useRef<number | null>(null)
  useEffect(() => {
    if (on && was.current !== null && n > was.current) stackBoxes(anchor.current, was.current, n)
    was.current = on ? Math.max(was.current ?? 0, n) : null // the most so far: typing a number over again adds no box
  }, [n, on, anchor])
}
