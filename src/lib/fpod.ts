const low = (v: string | null | undefined) => String(v ?? '').trim().toLowerCase()

/** FPOD set and not the same port as POD. The ports themselves are compared first, so one port under two spellings is one place (F71; SQL 3324). */
export const fpodDiffersFrom = (fpod: string | null | undefined, pod: string | null | undefined, fpodId?: string | null, podId?: string | null): boolean =>
  !!low(fpod) && low(fpod) !== low(pod) && !(fpodId && fpodId === podId)
