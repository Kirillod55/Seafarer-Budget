import { useEffect, useLayoutEffect, useRef } from 'react'
import { alive } from '@shared/alive.ts'
import { money } from '@shared/format.ts'
import type { Account, Category, Transaction } from '@shared/types.ts'
import { MONTHS_GEN } from '../ui/dates.ts'
import { prefersReducedMotion } from '../ui/motion.ts'
import { TxRow } from './TxRow.tsx'

/** «Сегодня», «21 октября»; another year gets its number: «30 декабря 2025». */
export function dayTitle(date: string, today: string): string {
  if (date === today) return 'Сегодня'
  const [y, m, d] = date.split('-').map(Number)
  const year = y === Number(today.slice(0, 4)) ? '' : ` ${y}`
  return `${d} ${MONTHS_GEN[m - 1]}${year}`
}

/** how long a newly appeared row counts as new (its slide-in is 0.6 s) */
const FRESH_MS = 700

/*
 * Records grouped by day in cards (spec §6 «Траты сгруппированы по дням», prototype home()/group()): a «Сегодня» /
 * «21 октября» heading aligned with the row text, a card of TxRows, newest day and newest record first, dividers
 * that start at the text, not at the edge. Lists show only alive, non-archived records. A record that appears
 * after the first render (a new one, or one brought back by «Отменить») slides in with a spring; when one record
 * comes or goes, the rows and days below it glide to their new place instead of jumping by a row.
 */
export function DayGroups({
  txs,
  categories,
  accounts,
  partnerName,
  onOpen,
  today,
  maxDays,
  totals = false,
  headings = true,
  tagColor,
}: {
  txs: Transaction[]
  categories: Category[]
  accounts: Account[]
  /** settings.partner_name; empty or null → «Она» */
  partnerName: string | null
  onOpen(id: string): void
  /** the user's local date (settings time zone): «Сегодня» */
  today: string
  /** show only the newest N days (the home screen shows 3) */
  maxDays?: number
  /** the day's spending (USD) right of each heading — the «Расходы» list */
  totals?: boolean
  /** false: no day heading over the card (the calendar's day card has its own) */
  headings?: boolean
  /** a list across accounts: tag each record with its account */
  tagColor?(a: Account): string
}) {
  const visible = txs
    .filter((t) => alive(t) && !t.archived)
    .sort((a, b) => (a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0))
  const byDay = new Map<string, Transaction[]>()
  for (const t of visible) byDay.set(t.date, [...(byDay.get(t.date) ?? []), t])
  const days = [...byDay.keys()].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0)).slice(0, maxDays ?? Infinity)

  // when each shown record first appeared (0 = was there on the first render): new ones slide in
  const born = useRef(new Map<string, number>())
  const mounted = useRef(false)
  const at = performance.now()
  const shownIds = days.flatMap((d) => byDay.get(d)!.map((t) => t.id))
  for (const id of shownIds) if (!born.current.has(id)) born.current.set(id, mounted.current ? at : 0)
  useEffect(() => {
    mounted.current = true
    // forget rows that left the list, so one brought back by «Отменить» slides in again
    const keep = new Set(shownIds)
    for (const id of born.current.keys()) if (!keep.has(id)) born.current.delete(id)
  })

  // where the row right after the change stands on screen, read before React moves it
  const box = useRef<HTMLDivElement>(null)
  const shown = useRef(shownIds)
  const next = useRef<{ i: number; top: number; inCard: boolean } | null>(null)
  const rowAt = (i: number) => box.current?.querySelectorAll<HTMLElement>('.group > *')[i]
  const was = shown.current
  const grew = shownIds.length - was.length
  if (Math.abs(grew) === 1) {
    const from = was.findIndex((id, k) => id !== shownIds[k]) + (grew < 0 ? 1 : 0)
    const row = was[from] !== undefined && was[from] === shownIds[from + grew] ? rowAt(from) : undefined
    next.current = row ? { i: from + grew, top: row.getBoundingClientRect().top, inCard: !!row.previousElementSibling } : null
  }
  useLayoutEffect(() => {
    shown.current = shownIds
    const n = next.current
    next.current = null
    const row = n && rowAt(n.i)
    if (!row || prefersReducedMotion() || typeof row.animate !== 'function') return
    const dy = n.top - row.getBoundingClientRect().top
    // the first row of a day moves with its heading, unless the record that went stood above it in the same card
    const el = n.inCard || row.previousElementSibling ? row : row.closest<HTMLElement>('.daygroup')
    el?.animate([{ marginTop: `${dy}px` }, { marginTop: '0px' }], { duration: 360, easing: 'cubic-bezier(.32,.72,0,1)' })
  })

  if (days.length === 0) return <p className="muted empty">Записей пока нет</p>

  const catById = new Map(categories.map((c) => [c.id, c]))
  const accById = new Map(accounts.map((a) => [a.id, a]))

  return (
    <div ref={box} className="days">
      {days.map((day) => {
        const rows = byDay.get(day)!
        const spent = rows.filter((t) => t.kind === 'expense').reduce((s, t) => s + t.amount_usd, 0)
        return (
          <section key={day} className="daygroup" data-flip-key={`day-${day}`}>
            {headings && (
              <h3 className={`section${totals ? ' dsec' : ''}`}>
                <span>{dayTitle(day, today)}</span>
                {totals && <span className="num">{money(spent, 'USD')}</span>}
              </h3>
            )}
            <div className="group">
              {rows.map((t) => {
                const b = born.current.get(t.id) ?? 0
                return (
                  <TxRow
                    key={t.id}
                    tx={t}
                    category={t.category_id ? catById.get(t.category_id) : undefined}
                    account={accById.get(t.account_id)}
                    toAccount={t.to_account_id ? accById.get(t.to_account_id) : undefined}
                    partnerName={partnerName}
                    onOpen={onOpen}
                    tagColor={tagColor}
                    className={b > 0 && at - b < FRESH_MS ? 'row-in' : undefined}
                  />
                )
              })}
            </div>
          </section>
        )
      })}
    </div>
  )
}
