// Group 3 of spec §5: reports by day/period/category/word/person, month comparison, search with buttons.
import { addDays, monthOf, prevMonth } from '../dates.ts'
import { matchCategory, matchDictionary, normalize, stripPunct, takeDate } from '../parser.ts'
import { round2 } from '../fx.ts'
import { reservedUsd, reservingGoalMoves } from '../calc.ts'
import type { Transaction } from '../types.ts'
import { sameWord } from '../fuzzy.ts'
import { aiQuestion } from './ai.ts'
import { isBorrowed } from './recurring.ts'
import { byPerson, daysReport, monthText } from './commands.ts'
import { cap, dayMonth, describeTx, load, monthName, partnerName, records, send, usd } from './ctx.ts'
import type { Ctx, Keyboard, Snapshot } from './ctx.ts'
import type { BotReply } from './types.ts'

const MONTH_NOM: Record<string, number> = {
  'январе': 1, 'феврале': 2, 'марте': 3, 'апреле': 4, 'мае': 5, 'июне': 6, 'июле': 7, 'августе': 8, 'сентябре': 9, 'октябре': 10, 'ноябре': 11, 'декабре': 12,
  'январь': 1, 'января': 1, 'февраль': 2, 'февраля': 2, 'март': 3, 'марта': 3, 'апрель': 4, 'апреля': 4, 'май': 5, 'мая': 5,
  'июнь': 6, 'июня': 6, 'июль': 7, 'июля': 7, 'август': 8, 'августа': 8, 'сентябрь': 9, 'сентября': 9, 'октябрь': 10,
  'октября': 10, 'ноябрь': 11, 'ноября': 11, 'декабрь': 12, 'декабря': 12,
}

/** «сентябрь» -> the latest such month not after today ('YYYY-MM'). */
function namedMonth(words: string[], today: string): string | null {
  for (const w of words) {
    const n = MONTH_NOM[stripPunct(w)]
    if (!n) continue
    let y = Number(today.slice(0, 4))
    if (n > Number(today.slice(5, 7))) y--
    return `${y}-${String(n).padStart(2, '0')}`
  }
  return null
}

const sumUsd = (txs: Transaction[]) => round2(txs.reduce((s, t) => s + t.amount_usd, 0))
const exp = (txs: Transaction[]) => txs.filter((t) => t.kind === 'expense')

/** The word stands in the note, in any case ending. */
const inNote = (note: string, w: string) => note.toLowerCase().split(/\s+/).some((x) => sameWord(stripPunct(x), w))

export const REPORT_RE = /^(сколько|траты|итог|сравни|мои траты|кто сколько|отч[её]т за|расходы|доходы(?= за | в |$))(?![\p{L}\d])/u

/** A report phrase, or null when the text is not one. */
export async function report(ctx: Ctx, text: string): Promise<BotReply[] | null> {
  const t = normalize(text).replace(/[?!.]+$/, '')
  if (!REPORT_RE.test(t)) return null
  const snap = await load(ctx)
  const words = t.split(' ')
  const name = partnerName(ctx.settings).toLowerCase()

  if (/^сравни/.test(t)) return [send(ctx, compare(ctx, snap, monthOf(ctx.today)))]

  // the period: a named month, «за неделю», a day (вчера / 21 октября / 21.10), else this month
  const month = namedMonth(words, ctx.today) ?? (/прошл\S* месяц/.test(t) ? prevMonth(monthOf(ctx.today)) : null)
  const all = /(?<!\p{L})вс[её] время/u.test(t)
  const week = /недел/.test(t)
  const lastWeek = /прошл\S* недел/.test(t)
  const from = addDays(ctx.today, lastWeek ? -13 : -6)
  const to = lastWeek ? addDays(ctx.today, -7) : ctx.today
  const d = takeDate(words.filter((w) => w !== 'сколько'), ctx.today)
  const day = !month && !week && !all ? d.date : null
  const rest = (day ? d.tokens : words).filter((w) => !['сколько', 'траты', 'итог', 'за', 'в', 'этом', 'месяце', 'месяц', 'на', 'ушло',
    'потратил', 'потратила', 'потратили', 'отчёт', 'отчет', 'расходы', 'неделю', 'неделя', 'неделе', 'всего', 'по', 'было', 'я', 'мы', 'с', 'месяцем', ...(all ? ['всё', 'все', 'время'] : [])].includes(stripPunct(w)) && !/^прошл/.test(w) && !MONTH_NOM[stripPunct(w)])
  const inPeriod = (tx: Transaction) => all || (day ? tx.date === day : week ? tx.date >= from && tx.date <= to : monthOf(tx.date) === (month ?? monthOf(ctx.today)))
  const periodName = all ? 'всё время' : day ? dayMonth(day) : week ? (lastWeek ? 'прошлую неделю' : 'неделю') : monthName(month ?? monthOf(ctx.today))

  // income and money set aside are not expenses with such a word in the note
  if (/заработа|доход|получил|зарплат/.test(t)) {
    const came = snap.txs.filter((x) => x.kind === 'income' && inPeriod(x))
    const lent = came.filter((x) => isBorrowed(x, snap.categories))
    const rows = came.filter((x) => !lent.includes(x))
    return [send(ctx, `Доходы за ${periodName}: ${usd(sumUsd(rows))}${rows.length ? ` · ${records(rows.length)}` : ''}${lent.length ? `\nЕщё взял в долг: ${usd(sumUsd(lent))}` : ''}`)]
  }
  if (/отложил|отложено|накопил/.test(t)) {
    const moves = reservingGoalMoves(snap.moves, snap.goals)
    const lines = snap.goals.map((g) => ({ g, held: reservedUsd(moves, g.id) })).filter((x) => x.held > 0)
    if (lines.length === 0) return [send(ctx, 'В цели пока ничего не отложено')]
    return [send(ctx, [`Отложено в цели: ${usd(reservedUsd(moves))}`, ...lines.map((x) => `🎯 ${x.g.name}: ${usd(x.held)}`)].join('\n'))]
  }

  // people
  if (/кто сколько/.test(t) || /^мои траты/.test(t) || rest.some((w) => stripPunct(w) === name)) {
    const rows = exp(snap.txs.filter(inPeriod))
    const mine = rows.filter((x) => x.author === 'owner')
    const her = rows.filter((x) => x.author === 'partner')
    if (/^мои траты/.test(t)) {
      const own = ctx.author === 'owner' ? mine : her
      return [send(ctx, `Твои траты за ${periodName}: ${usd(sumUsd(own))} · ${records(own.length)}`)]
    }
    if (rest.some((w) => stripPunct(w) === name)) return [send(ctx, `${cap(partnerName(ctx.settings))} за ${periodName}: ${usd(sumUsd(her))} · ${records(her.length)}`)]
    return [send(ctx, `За ${periodName}: Я ${usd(sumUsd(mine))} · ${partnerName(ctx.settings)} ${usd(sumUsd(her))} · всего ${usd(sumUsd(rows))}`)]
  }

  // a category or a word
  const left = rest.map(stripPunct).filter((w) => w.length >= 3)
  if (left.length === 1 && /^(ед[ауые]|питание)$/.test(left[0])) {
    const food = new Set(snap.categories.filter((c) => /^(продукты|кафе)/i.test(c.name)).map((c) => c.id))
    const rows = exp(snap.txs.filter(inPeriod)).filter((x) => x.category_id !== null && food.has(x.category_id))
    return [send(ctx, `🍽 Еда за ${periodName}: ${usd(sumUsd(rows))} · ${records(rows.length)}${byPerson(ctx, rows)}`)]
  }
  if (left.length) {
    const cat = matchCategory(left, snap.categories) ?? matchDictionary(left, snap.categories)
    const isName = cat && left.some((w) => cat.name.toLowerCase().startsWith(w.slice(0, 4)))
    // a category by its name («кафе») counts the category; any other word counts the notes that have it
    const rows = exp(snap.txs.filter(inPeriod)).filter((x) => isName
      ? x.category_id === cat!.id
      : left.some((w) => inNote(x.note, w) || x.note.toLowerCase().includes(w.slice(0, Math.max(4, w.length - 2)))))
    if (!isName && rows.length === 0) return (await aiQuestion(ctx, text)) ?? [send(ctx, `Трат «${left.join(' ')}» за ${periodName} не нашёл`)]
    const label = isName ? `${cat!.icon} ${cat!.name}` : `«${left.join(' ')}»`
    return [send(ctx, `${label} за ${periodName}: ${usd(sumUsd(rows))} · ${records(rows.length)}${byPerson(ctx, rows)}`)]
  }

  if (all) {
    const rows = exp(snap.txs)
    return [send(ctx, `Траты за всё время: ${usd(sumUsd(rows))} · ${records(rows.length)}${byPerson(ctx, rows)}`)]
  }
  if (day) return [send(ctx, daysReport(ctx, snap, day, day, cap(dayMonth(day))))]
  if (week) return [send(ctx, daysReport(ctx, snap, from, to, `За ${periodName}`))]
  return [send(ctx, monthText(ctx, snap, month ?? monthOf(ctx.today)))]
}

/** «сравни с прошлым месяцем»: totals and per category with ↑/↓ %. */
function compare(_ctx: Ctx, snap: Snapshot, month: string): string {
  const prev = prevMonth(month)
  const cur = exp(snap.txs.filter((t) => monthOf(t.date) === month))
  const old = exp(snap.txs.filter((t) => monthOf(t.date) === prev))
  const pct = (a: number, b: number) => (b > 0 ? `${a >= b ? '↑' : '↓'} ${Math.round(Math.abs(a - b) / b * 100)}%` : 'новое')
  const lines = [`${cap(monthName(month))}: ${usd(sumUsd(cur))} · ${cap(monthName(prev))}: ${usd(sumUsd(old))} · ${pct(sumUsd(cur), sumUsd(old))}`]
  const ids = [...new Set([...cur, ...old].map((t) => t.category_id))]
  const rows = ids.map((id) => {
    const a = sumUsd(cur.filter((t) => t.category_id === id))
    const b = sumUsd(old.filter((t) => t.category_id === id))
    const c = snap.categories.find((x) => x.id === id)
    return { a, line: `${c ? `${c.icon} ${c.name}` : '❔ Без категории'}: ${usd(a)} (было ${usd(b)}) ${pct(a, b)}` }
  }).sort((x, y) => y.a - x.a)
  return [...lines, '', ...rows.map((r) => r.line)].join('\n')
}

export const SEARCH_RE = /^(найди|найти|поиск|последние|\/last)(?![\p{L}\d])/u

/** «найди такси», «найди 420», «последние 10 записей», /last: up to 10 records of 90 days, newest first. */
export async function search(ctx: Ctx, text: string): Promise<BotReply[]> {
  const snap = await load(ctx)
  const t = normalize(text)
  const words = t.split(' ').slice(1).map(stripPunct).filter((w) => w && !['записи', 'записей', 'запись', 'трат', 'траты'].includes(w))
  const latest = /^(последние|\/last)/.test(t)
  const limit = Math.min(10, latest && /^\d+$/.test(words[0] ?? '') ? Number(words[0]) : 10)
  const from = addDays(ctx.today, -89)
  const cat = !latest && words.length ? (matchCategory(words, snap.categories) ?? matchDictionary(words, snap.categories)) : null
  const rows = snap.txs
    .filter((x) => !x.archived && x.date >= from && x.date <= ctx.today && (x.kind === 'expense' || x.kind === 'income'))
    .filter((x) => latest || words.every((w) => /^\d/.test(w)
      ? String(x.amount) === w.replace(',', '.')
      : x.note.toLowerCase().includes(w) || inNote(x.note, w) || (cat !== null && x.category_id === cat.id)))
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))
    .slice(0, limit)
  if (rows.length === 0) return [send(ctx, 'Ничего не нашёл за 90 дней')]
  const lines = rows.map((x, i) => `${i + 1}) ${describeTx(x, snap, ctx)}${x.note ? ` · ${x.note}` : ''}${x.date === ctx.today ? '' : ''}`)
  const kb: Keyboard = []
  for (let i = 0; i < rows.length; i += 2) {
    kb.push(rows.slice(i, i + 2).flatMap((x, k) => [
      { text: `✏️ ${i + k + 1}`, callback_data: `se:${x.id}` },
      { text: `✕ ${i + k + 1}`, callback_data: `x:${x.id}` },
    ]))
  }
  return [send(ctx, `Нашёл ${records(rows.length)}:\n${lines.join('\n')}\nОтветь на это сообщение, чтобы исправить: «2 90», «2 вчера», «2 наличные»`, kb)]
}
