// Read-only commands and /undo: /today /week /month /left /balance /goals /limits /export, days to landing.
import { activeBalances, balanceUsd, freeUsd, goalProgress, limitStatus, monthReport, reservedUsd, reservingGoalMoves } from '../calc.ts'
import { toCsv } from '../csv.ts'
import { addDays, daysBetween, monthOf, prevMonth } from '../dates.ts'
import { round2 } from '../fx.ts'
import { ratesText } from '../ratesText.ts'
import { RESTORE_MS } from '../wipe.ts'
import { restoreBatch } from './clear.ts'
import type { Goal, Transaction } from '../types.ts'
import {
  accountLine, activeAccounts, balanceText, binPatch, budgetOf, cap, dayMonth, daysText, describeTx, isMulti, load, monthName, partnerName,
  records, restoreButton, send, toMonth, toOwner, usd, usdWhole,
} from './ctx.ts'
import type { Ctx, Keyboard, Snapshot } from './ctx.ts'
import type { BotReply } from './types.ts'

const sumUsd = (txs: Transaction[]) => round2(txs.reduce((s, t) => s + t.amount_usd, 0))
const expenses = (txs: Transaction[]) => txs.filter((t) => t.kind === 'expense')

/** «(Я $25 · Маша $11.68)» when the second person spent anything. */
export function byPerson(ctx: Ctx, txs: Transaction[]): string {
  const her = expenses(txs).filter((t) => t.author === 'partner')
  if (her.length === 0) return ''
  const mine = expenses(txs).filter((t) => t.author === 'owner')
  return ` (Я ${usd(sumUsd(mine))} · ${partnerName(ctx.settings)} ${usd(sumUsd(her))})`
}

export async function today(ctx: Ctx): Promise<BotReply[]> {
  const snap = await load(ctx)
  const rows = expenses(snap.txs).filter((t) => t.date === ctx.today)
  if (rows.length === 0) return [send(ctx, 'Сегодня трат нет')]
  const lines = rows.map((t) => `• ${describeTx(t, snap, ctx)}`)
  return [send(ctx, `Сегодня потрачено ${usd(sumUsd(rows))}${byPerson(ctx, rows)}:\n${lines.join('\n')}`)]
}

/** Spending per day over [from, to] and the total. */
export function daysReport(ctx: Ctx, snap: Snapshot, from: string, to: string, title: string): string {
  const rows = expenses(snap.txs).filter((t) => t.date >= from && t.date <= to)
  if (rows.length === 0) return `${title}: трат нет`
  const lines: string[] = []
  for (let d = to; d >= from; d = addDays(d, -1)) {
    const day = rows.filter((t) => t.date === d)
    if (day.length) lines.push(`${dayMonth(d)} — ${usd(sumUsd(day))}`)
  }
  return `${title}: ${usd(sumUsd(rows))}${byPerson(ctx, rows)}\n${lines.join('\n')}`
}

export async function week(ctx: Ctx): Promise<BotReply[]> {
  const snap = await load(ctx)
  return [send(ctx, daysReport(ctx, snap, addDays(ctx.today, -6), ctx.today, 'За неделю'))]
}

/** «Итого за октябрь: $…», categories by amount, «Сентябрь: $…». */
export function monthText(ctx: Ctx, snap: Snapshot, month: string, txs = snap.txs): string {
  const rep = monthReport(txs, month)
  const name = monthName(month)
  if (rep.byCategory.length === 0) return `За ${name} трат нет`
  const lines = rep.byCategory.map((c) => {
    const cat = snap.categories.find((x) => x.id === c.categoryId)
    const label = cat ? `${cat.icon} ${cat.name}` : '❔ Без категории'
    return `${label} · ${usd(c.usd)} (${Math.round(c.share * 100)}%)`
  })
  const prev = rep.prevTotalUsd > 0 ? `\n${cap(monthName(prevMonth(month)))}: ${usd(rep.prevTotalUsd)}` : ''
  const inMonth = txs.filter((t) => monthOf(t.date) === month)
  return `Итого за ${name}: ${usd(rep.totalUsd)}${byPerson(ctx, inMonth)}${prev}\n\n${lines.join('\n')}`
}

export async function month(ctx: Ctx, m = monthOf(ctx.today)): Promise<BotReply[]> {
  return [send(ctx, monthText(ctx, await load(ctx), m))]
}

const MORE: Keyboard = [[{ text: 'Как посчитано', callback_data: 'cmd:why' }, { text: 'Траты за сегодня', callback_data: 'cmd:today' }]]

/** /left by spec §5 and the states of §2. */
export async function left(ctx: Ctx): Promise<BotReply[]> {
  const snap = await load(ctx)
  const b = budgetOf(ctx, snap)
  const s = ctx.settings
  const balance = balanceUsd(activeBalances(snap.txs, snap.accounts), snap.rates, ctx.today)
  if (b.state === 'no_date') {
    return [send(ctx, `Баланс ${usdWhole(balance)} · потрачено сегодня ${usd(b.spentToday)}\nУкажи дату посадки: «посадка 20 декабря» — и я посчитаю, сколько можно тратить в день.`)]
  }
  if (b.state === 'sea') {
    return [send(ctx, `Баланс ${usdWhole(balance)} · потрачено сегодня ${usd(b.spentToday)}\nВернулся? Укажи новую дату посадки: «посадка 20 декабря».`)]
  }
  const days = b.days - 1 // b.days counts today too
  const head = b.leftToday < 0
    ? `Сегодня перерасход ${usd(-b.leftToday)} (бюджет ${usd(b.perDay)})`
    : `Сегодня можно ещё ${usd(b.leftToday)}${b.spentToday ? ` из ${usd(b.perDay)}` : ''}`
  const lines = [head, `Баланс: ${usdWhole(balance)}`, `Посадка: ${dayMonth(s.next_contract_date!)}, ${days ? `через ${daysText(days)}` : 'сегодня'}`]
  if (s.reserve_usd > 0) lines.push(`Запас: ${usdWhole(s.reserve_usd)}`)
  if (b.state === 'reserve') lines.push('⚠️ Ты тратишь запас к посадке')
  return [send(ctx, lines.join('\n'), MORE)]
}

/** «почему столько»: the daily sum step by step. */
export async function why(ctx: Ctx): Promise<BotReply[]> {
  const snap = await load(ctx)
  const b = budgetOf(ctx, snap)
  if (b.state === 'no_date' || b.state === 'sea') return left(ctx)
  const reserved = reservedUsd(reservingGoalMoves(snap.moves, snap.goals))
  const lines = ['Как посчитано:', `Баланс на утро: ${usd(b.balanceMorningUsd)}`]
  if (reserved) lines.push(`− цели: ${usd(reserved)}`)
  if (ctx.settings.reserve_usd > 0) lines.push(`− запас: ${usd(ctx.settings.reserve_usd)}`)
  lines.push(`= свободно: ${usd(b.freeMorningUsd)}`, `÷ ${daysText(b.days)} до посадки, считая сегодня`, `= ${usd(b.perDay)} в день`,
    `Потрачено сегодня: ${usd(b.spentToday)}`, b.leftToday < 0 ? `Перерасход: ${usd(-b.leftToday)}` : `Осталось на сегодня: ${usd(b.leftToday)}`)
  if (snap.txs.some((t) => t.kind === 'income' && t.date === ctx.today)) lines.push('Сегодняшний доход войдёт в расчёт завтра')
  return [send(ctx, lines.join('\n'))]
}

/** «самая большая трата»: the top of this month. */
export async function top(ctx: Ctx): Promise<BotReply[]> {
  const snap = await load(ctx)
  const m = monthOf(ctx.today)
  const rows = monthReport(snap.txs, m).top
  if (rows.length === 0) return [send(ctx, `За ${monthName(m)} трат нет`)]
  return [send(ctx, `Самые большие траты за ${monthName(m)}:\n${rows.map((t, i) => `${i + 1}) ${describeTx(t, snap, ctx)}${t.note ? ` · ${t.note}` : ''}`).join('\n')}`)]
}

/** Days until the landing date (nothing changes). */
export function daysToLanding(ctx: Ctx): BotReply[] {
  const d = ctx.settings.next_contract_date
  if (!d) return [send(ctx, 'Дата посадки не задана. Напиши: «посадка 20 декабря»')]
  const n = daysBetween(ctx.today, d)
  if (n < 0) return [send(ctx, `Посадка была ${dayMonth(d)}. Укажи новую: «посадка 20 декабря»`)]
  return [send(ctx, n === 0 ? `Посадка сегодня, ${dayMonth(d)}` : `До посадки ${daysText(n)} — ${dayMonth(d)}`)]
}

/** /currency: the dollar and the euro in hryvnias and lei, buy and sell. */
export async function currency(ctx: Ctx): Promise<BotReply[]> {
  const [snap, bank] = await Promise.all([load(ctx), ctx.store.bankRates()])
  return [send(ctx, ratesText(snap.rates, ctx.today, dayMonth, bank))]
}

/** /balance: per active account by currency (≈ $), total, set aside for goals, free. */
export async function balance(ctx: Ctx): Promise<BotReply[]> {
  const snap = await load(ctx)
  const lines: string[] = []
  const all = activeBalances(snap.txs, snap.accounts)
  const inUsd = Object.entries(all).every(([c, v]) => c === 'USD' || Math.abs(v) < 0.005)
  if (isMulti(ctx.settings)) for (const a of activeAccounts(snap.accounts)) lines.push(accountLine(ctx, snap, a))
  else if (!inUsd) lines.push(balanceText(ctx, snap, all))
  const total = balanceUsd(all, snap.rates, ctx.today)
  const reserved = reservedUsd(reservingGoalMoves(snap.moves, snap.goals))
  lines.push(`Всего ${inUsd ? '' : '≈ '}${usdWhole(total)}`)
  if (reserved) lines.push(`Отложено в цели: ${usdWhole(reserved)}`)
  if (ctx.settings.reserve_usd > 0) lines.push(`Запас к посадке: ${usdWhole(ctx.settings.reserve_usd)}`)
  lines.push(`Свободно: ${usdWhole(freeUsd(total, reserved, ctx.settings))}`)
  return [send(ctx, `💰 Сколько денег\n${lines.join('\n')}`)]
}

/** One goal: how much is there, then the deadline and whether the pace of the last 90 days is enough. */
export function goalText(ctx: Ctx, snap: Snapshot, g: Goal): string {
  const p = goalProgress(g, snap.moves, ctx.today)
  const lines = [`🎯 ${g.name}: ${usdWhole(p.savedUsd)} из ${usdWhole(g.target_usd)} (${Math.round(p.share * 100)}%)`]
  if (p.savedUsd >= g.target_usd) return [...lines, '✅ Собрано'].join('\n')
  if (g.deadline && g.deadline < ctx.today) lines.push(`Срок вышел ${dayMonth(g.deadline)}`)
  else if (g.deadline) lines.push(`Срок ${dayMonth(g.deadline)} ${g.deadline.slice(0, 4)}${p.perMonthNeeded ? `: нужно ${usdWhole(p.perMonthNeeded)} в месяц` : ''}`)
  if (p.etaDate) {
    lines.push(!g.deadline || g.deadline < ctx.today ? `Наберётся к ${toMonth(p.etaDate)}`
      : p.etaDate <= g.deadline ? `✅ Успеваешь: наберётся к ${toMonth(p.etaDate)}` : `⚠️ Как сейчас — успеешь только к ${toMonth(p.etaDate)}`)
  }
  return lines.join('\n')
}

export async function goals(ctx: Ctx): Promise<BotReply[]> {
  const snap = await load(ctx)
  const list = snap.goals.filter((g) => !g.archived)
  if (list.length === 0) return [send(ctx, 'Целей пока нет. Напиши: «новая цель отпуск 2000$ к июню»')]
  return [send(ctx, list.map((g) => goalText(ctx, snap, g)).join('\n\n'))]
}

export async function limits(ctx: Ctx): Promise<BotReply[]> {
  const snap = await load(ctx)
  if (snap.limits.length === 0) return [send(ctx, 'Лимитов нет. Напиши: «лимит на кафе 150$»')]
  const m = monthOf(ctx.today)
  const lines = snap.limits.map((l) => {
    const st = limitStatus(l, snap.txs, m)
    const c = snap.categories.find((x) => x.id === l.category_id)
    const word = st.level === 'over' ? '🔴 превышен' : st.level === 'warn' ? '⚠️ почти всё' : 'в норме'
    return `${c ? `${c.icon} ${c.name}` : 'Категория'}: ${usd(st.spentUsd)} из ${usd(l.monthly_usd)} · ${word}`
  })
  return [send(ctx, `Лимиты за ${monthName(m)}:\n${lines.join('\n')}`)]
}

/** CSV of all live records as a document, to whoever asked. */
export async function exportCsv(ctx: Ctx): Promise<BotReply[]> {
  const snap = await load(ctx)
  const rows = [...snap.txs].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  return [csvDocument(ctx.chatId, `seafarer-budget-${ctx.today}.csv`, toCsv(rows, snap.categories, snap.accounts, ctx.settings.partner_name), `Выгрузка · ${records(rows.length)} · открыть в Excel`)]
}

export function csvDocument(chatId: number, filename: string, content: string, caption: string): BotReply {
  return { method: 'sendDocument', payload: { chat_id: chatId, document: { filename, content }, caption } }
}

/** /undo: the writer's newest — record, goal move or (24 h) deleted batch. */
export async function undo(ctx: Ctx): Promise<BotReply[]> {
  const [snap, bin] = await Promise.all([load(ctx), ctx.store.binnedTransactions()])
  const mine = <T extends { author: string; source: string }>(r: T) => r.author === ctx.author && r.source === 'bot'
  const tx = snap.txs.filter(mine).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
  const move = snap.moves.filter(mine).sort((a, b) => b.created_at.localeCompare(a.created_at))[0]
  const nowMs = ctx.now.getTime()
  const fresh = bin.filter((t) => t.deleted_at && nowMs - Date.parse(t.deleted_at) <= RESTORE_MS &&
    (ctx.author === 'owner' || t.author === 'partner') && t.deleted_batch !== t.id)
  const batchAt = fresh.reduce((m, t) => (t.deleted_at! > m ? t.deleted_at! : m), '')
  const candidates = [
    tx && { at: tx.created_at, kind: 'tx' as const },
    move && { at: move.created_at, kind: 'move' as const },
    batchAt && { at: batchAt, kind: 'bin' as const },
  ].filter(Boolean) as { at: string; kind: 'tx' | 'move' | 'bin' }[]
  const pick = candidates.sort((a, b) => Date.parse(b.at) - Date.parse(a.at))[0]
  if (!pick) return [send(ctx, 'Нечего отменять')]
  const name = partnerName(ctx.settings)
  if (pick.kind === 'tx') {
    // batch = the record's own id marks what /undo itself removed: the next /undo goes further back, not here again
    await ctx.store.updateTx(tx.id, binPatch(ctx, tx.id))
    const line = describeTx(tx, snap, ctx)
    return [send(ctx, `Удалено: ${line}`, restoreButton(tx.id)), ...toOwner(ctx, `${name} отменила: ${line}`)]
  }
  if (pick.kind === 'move') {
    await ctx.store.update('goal_moves', move.id, { deleted: true })
    const g = snap.goals.find((x) => x.id === move.goal_id)
    const line = `цель «${g?.name ?? ''}» ${move.amount_usd >= 0 ? '+' : ''}${usd(move.amount_usd)}`
    return [send(ctx, `Отменено: ${line}`), ...toOwner(ctx, `${name} отменила: ${line}`)]
  }
  const batch = fresh.find((t) => t.deleted_at === batchAt)!.deleted_batch
  return restoreBatch(ctx, batch)
}

