// All user-facing text lives in ar.ts and en.ts. This file picks the language and has the number/date/state helpers.
import { getLang, numLocale } from '../prefs'
import { ar } from './ar'
import { en } from './en'

export const lang = getLang()
export const t: typeof ar = lang === 'en' ? en : ar

export const fmtMoney = (n: number | null | undefined): string =>
  n == null ? '' : new Intl.NumberFormat(numLocale(), { maximumFractionDigits: 0 }).format(n) + ' ' + t.currency
export const fmtDate = (d: string | null | undefined) =>
  d ? new Intl.DateTimeFormat(numLocale(), { dateStyle: 'medium' }).format(new Date(d)) : ''
export const fmtNum = (n: number) => new Intl.NumberFormat(numLocale()).format(n)

/** The single "الحالة" of a timeline item: a stage (before work starts) or a completion step. */
export function itemState(i: { stage?: string | null; progress: number; status: string }): {
  label: string
  cls: string
} {
  if (i.stage) return { label: t.stages[i.stage] ?? i.stage, cls: i.stage }
  if (i.progress >= 100) return { label: t.allDone, cls: 'done' }
  if (i.progress > 0) return { label: t.donePct(fmtNum(i.progress)), cls: 'active' }
  return { label: t.itemStatus[i.status] ?? '', cls: i.status }
}
