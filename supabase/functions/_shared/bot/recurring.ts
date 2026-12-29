// Subscriptions and debts, found by the words of a record's note (no tables of their own). No npm imports.
import { addDays, daysBetween, monthOf } from '../dates.ts'
import { round2 } from '../fx.ts'
import { sameWord } from '../fuzzy.ts'
import { normalize, stripPunct } from '../parser.ts'
import type { Category, Transaction } from '../types.ts'
import { amountText, dayMonth, load, monthName, send, usd } from './ctx.ts'
import type { Ctx } from './ctx.ts'
import type { BotReply } from './types.ts'

const sumUsd = (txs: Transaction[]) => round2(txs.reduce((s, t) => s + t.amount_usd, 0))
const byDate = (a: Transaction, b: Transaction) => a.date.localeCompare(b.date)
const line = (t: Transaction, date = t.date) => `• ${dayMonth(date)} · ${whatText(t)}`
/** «$8 · подписка кино» */
export const whatText = (t: Transaction) => `${amountText({ ...t, kind: 'expense' })}${t.note ? ` · ${t.note}` : ''}`

const isMonthly = (t: Transaction) => t.kind === 'expense' && /подписк|интернет|мобильн|тариф|абонент/i.test(t.note)

/** The same day a month later; 31 January gives the last day of February. */
function monthLater(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const last = new Date(Date.UTC(y, m + 1, 0))
  return `${last.toISOString().slice(0, 8)}${String(Math.min(d, last.getUTCDate())).padStart(2, '0')}`
}

/** Monthly payments expected after today, up to `days` ahead: paid a month before and not paid again yet. */
export function upcoming(txs: Transaction[], today: string, days: number): { date: string; t: Transaction }[] {
  const rows = txs.filter(isMonthly)
  // shortcut: the same sum in the week before the due day counts as paid; two subscriptions of one price that close look like one
  const paid = (t: Transaction, due: string) => rows.some((x) => x.id !== t.id && x.date > t.date && x.date <= today &&
    x.amount === t.amount && x.currency === t.currency && daysBetween(x.date, due) <= 7)
  return rows.map((t) => ({ date: monthLater(t.date), t }))
    .filter((u) => u.date > today && u.date <= addDays(today, days) && !paid(u.t, u.date))
    .sort((a, b) => a.date.localeCompare(b.date))
}

/** «подписки»: what was paid this month and what may come within a week. */
export async function subs(ctx: Ctx): Promise<BotReply[]> {
  const { txs } = await load(ctx)
  const month = monthOf(ctx.today)
  const rows = txs.filter((t) => isMonthly(t) && monthOf(t.date) === month).sort(byDate)
  const soon = upcoming(txs, ctx.today, 7)
  if (rows.length + soon.length === 0) return [send(ctx, 'Подписок пока не записано. Пиши со словом «подписка»: подписка кино 8$')]
  const text = [`Подписки и интернет за ${monthName(month)}: ${usd(sumUsd(rows))}`, ...rows.map((t) => line(t))]
  if (soon.length) text.push('', 'Скоро, судя по прошлому месяцу:', ...soon.map((u) => line(u.t, u.date)))
  return [send(ctx, text.join('\n'))]
}

const DEBT_RE = /(?<!\p{L})(долг(а|у|ом|и|ов)?|займ(а|у|ы)?|за[её]м|занял(а|и)?|одолжил(а|и)?)(?!\p{L})/iu
export const isDebtText = (s: string) => DEBT_RE.test(s)
const isDebt = (t: Transaction, categories: Category[]) =>
  isDebtText(t.note) || /^долг/i.test(categories.find((c) => c.id === t.category_id)?.name ?? '')
/** Money borrowed: it came in, but was not earned. */
export const isBorrowed = (t: Transaction, categories: Category[]) => t.kind === 'income' && isDebt(t, categories) && !/верну/i.test(t.note)
// shortcut: only his own debts; «дал в долг» is left out, count it here when money is lent often
const isRepaid = (t: Transaction, categories: Category[]) => t.kind === 'expense' && isDebt(t, categories) && !/в долг|одолжил/i.test(t.note)

export const DEBT_RE_WHO = /^сколько (?:я )?(?:ещё |еще )?(?:должен|должна)(?: ещё| еще)?(?: (\S+).*)?$/

/** «долги» — all of them; «сколько я должен саше» — what is left for one person. */
export async function debts(ctx: Ctx, text = ''): Promise<BotReply[]> {
  const { txs, categories } = await load(ctx)
  const who = stripPunct(DEBT_RE_WHO.exec(normalize(text).replace(/[?!.]+$/, ''))?.[1] ?? '')
  const his = (t: Transaction) => !who || t.note.toLowerCase().split(/\s+/).some((w) => sameWord(stripPunct(w), who))
  const took = txs.filter((t) => isBorrowed(t, categories) && his(t)).sort(byDate)
  const gave = txs.filter((t) => isRepaid(t, categories) && his(t)).sort(byDate)
  if (took.length + gave.length === 0) return [send(ctx, who ? `Записей о долге «${who}» нет` : 'Долгов не записано. Пиши так: «+100$ взял в долг у саши», «отдал долг саше 50$»')]
  if (!who) {
    const part = (title: string, rows: Transaction[]) => rows.length ? [[`${title}: ${usd(sumUsd(rows))}`, ...rows.slice(-15).map((t) => line(t))].join('\n')] : []
    return [send(ctx, [...part('Взял в долг', took), ...part('Отдал', gave), 'По человеку: «сколько я должен саше»'].join('\n\n'))]
  }
  const left = round2(sumUsd(took) - sumUsd(gave))
  const end = took.length === 0 ? 'Сколько брал — не записано' : left > 0 ? `Осталось отдать: ${usd(left)}` : '✅ Всё отдано'
  return [send(ctx, [`Долг, «${who}»`, ...(took.length ? [`Взял: ${usd(sumUsd(took))}`] : []), `Отдал: ${usd(sumUsd(gave))}`, end].join('\n'))]
}
