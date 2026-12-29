// Subscriptions, debts, plain-word deposits and what the live AI check of 2026-12-29 found (made-up data).
import { beforeEach, describe, expect, it } from 'vitest'
import { resetAiCount } from '../groq.ts'
import type { AiAnswer, GroqPort } from '../groq.ts'
import { upcoming } from './recurring.ts'
import { cat, MemStore, msg, NOW, run, seedTx, SETTINGS, textOf } from './testkit.ts'
import type { Account, Transaction } from '../types.ts'

const acc = (id: string, name: string, sort: number): Account => ({ id, deleted: false, name, aliases: [], is_default: sort === 0, archived: false, sort })
const CAR = { id: 'g1', deleted: false, deleted_at: null, deleted_batch: null, name: 'Машина', target_usd: 5000, deadline: null, archived: false }
const tx = (date: string, amount: number, note: string, over: Partial<Transaction> = {}) => seedTx({ date, amount, amount_usd: amount, note, ...over })
function store(...rows: Transaction[]): MemStore {
  const s = new MemStore()
  s.settingsRow = { ...SETTINGS, accounts_mode: 'multi', partner_name: 'Маша', default_currency: 'USD' }
  s.accountRows = [acc('acc1', 'Основной', 0), acc('acc2-mono-0000', 'Монобанк', 1)]
  s.goalRows = [CAR]
  s.txRows = [tx('2026-10-01', 5000, 'зп', { kind: 'income' }), ...rows]
  return s
}
const say = async (s: MemStore, t: string) => textOf(await run(s, msg(t)))
/** An AI that always answers this. */
function ai(over: Partial<AiAnswer>): GroqPort & { calls: number } {
  const g = {
    calls: 0,
    async chat() { g.calls++; return { status: 200, body: { choices: [{ message: { content: JSON.stringify({ records: [], command: 'none', create_category: null, unsure: false, reason: '', ...over }) } }] } } },
    async transcribe() { return '' },
  }
  return g
}
const ask = async (s: MemStore, t: string, g: GroqPort) => textOf(await run(s, msg(t), NOW, { groq: g }))
beforeEach(() => resetAiCount())

describe('money for a goal in plain words is never an expense', () => {
  it('puts aside and takes back', async () => {
    const s = store()
    for (const t of ['Отложи 100 долларов на машину', 'отложил на машину 100$', 'отложи 100$']) expect(await say(s, t)).toContain('🎯 Машина: +$100')
    expect(await say(s, 'забери 50$ с цели машина')).toContain('🎯 Машина: $-50'.replace('$-', '-$'))
    expect(s.moveRows.map((m) => m.amount_usd)).toEqual([100, 100, 100, -50])
    expect(s.txRows).toHaveLength(1)
  })
  it('an unknown goal or no sum: nothing is written', async () => {
    const s = store()
    expect(await say(s, 'отложи 100$ на дачу')).toContain('Твои цели: Машина')
    expect(await say(s, 'отложи на машину')).toContain('Сколько отложить?')
    expect(s.moveRows).toHaveLength(0)
    expect(s.txRows).toHaveLength(1)
  })
  it('«забрал посылку 100» is still an expense', async () => {
    const s = store()
    await say(s, 'забрал посылку 100')
    expect(s.txRows).toHaveLength(2)
  })
})

describe('questions the bot missed', () => {
  it('how much today, balance by account', async () => {
    const s = store(tx('2026-10-20', 40, 'обед', { account_id: 'acc2-mono-0000' }))
    expect(await say(s, 'сколько я могу сегодня потратить?')).toContain('Баланс $4,960')
    expect(await say(s, 'сколько денег на монобанке')).toBe('Монобанк: -$40')
    expect(await say(s, 'покажи баланс по счетам, пожалуйста')).toContain('Сколько денег')
  })
  it('a person in any case ending; «за всё время»', async () => {
    const s = store(tx('2026-10-03', 10, 'пиццу саше'), tx('2026-10-04', 5, 'саша обед'), tx('2026-09-04', 7, 'дал саше'), tx('2026-10-05', 90, 'сашими'))
    expect(await say(s, 'сколько потратил на сашу')).toBe('«сашу» за октябрь: $15 · 2 записи')
    expect(await say(s, 'сколько потратил на сашу за всё время')).toBe('«сашу» за всё время: $22 · 3 записи')
    expect(await say(s, 'найди сашу')).toContain('Нашёл 3 записи')
  })
  it('borrowed money is not earned', async () => {
    const s = store(tx('2026-10-05', 100, 'взял в долг у пети', { kind: 'income' }))
    expect(await say(s, 'сколько я заработал')).toBe('Доходы за октябрь: $5,000 · 1 запись\nЕщё взял в долг: $100')
  })
})

describe('with the AI', () => {
  it('a filler word before the records: the AI gets the text, a list with a missing sum does not', async () => {
    const s = store()
    const g = ai({ records: [{ kind: 'expense', amount: 1000, currency: 'UAH', category: 'Авто', account: null, days_ago: 0, note: 'заправка' }] })
    expect(await ask(s, 'слушай, заправился на косарь', g)).toContain('Понял так')
    expect(s.txRows).toHaveLength(2)
    expect(await ask(s, 'кофе 80\nтакси', g)).toContain('без суммы')
    expect(g.calls).toBe(1)
  })
  it('a question with no match may become a command, never a record and never an undo', async () => {
    const s = store()
    expect(await ask(s, 'сколько у меня добра', ai({ command: 'balance' }))).toContain('Сколько денег')
    expect(await ask(s, 'сколько на бензин', ai({ command: 'none' }))).toContain('не нашёл')
    const bad = ai({ command: 'undo', records: [{ kind: 'expense', amount: 5, currency: 'USD', category: 'Авто', account: null, days_ago: 0, note: 'x' }] })
    expect(await ask(s, 'сколько на бензин', bad)).toContain('не нашёл')
    expect(s.txRows).toHaveLength(1)
  })
})

describe('subscriptions', () => {
  const rows = [tx('2026-09-22', 8, 'подписка кино'), tx('2026-09-23', 5, 'подписка'), tx('2026-09-30', 20, 'интернет'), tx('2026-10-19', 5, 'подписка'), tx('2026-10-05', 3, 'подписка музыка')]
  it('upcoming: a month later, unless already paid', () => {
    expect(upcoming(rows, '2026-10-21', 1).map((u) => [u.date, u.t.note])).toEqual([['2026-10-22', 'подписка кино']])
    // 23 September is paid on 19 October; 30 September comes on the 30th
    expect(upcoming(rows, '2026-10-21', 10).map((u) => u.t.note)).toEqual(['подписка кино', 'интернет'])
    // 31 January → 28 February
    expect(upcoming([tx('2027-01-31', 8, 'подписка')], '2027-02-27', 1)[0].date).toBe('2027-02-28')
  })
  it('«подписки»: this month and what comes next', async () => {
    expect(await say(store(...rows), 'какие у меня подписки')).toBe(
      'Подписки и интернет за октябрь: $8\n• 5 октября · $3 · подписка музыка\n• 19 октября · $5 · подписка\n\nСкоро, судя по прошлому месяцу:\n• 22 октября · $8 · подписка кино')
    expect(await say(store(), 'подписки')).toContain('Подписок пока не записано')
  })
})

describe('debts', () => {
  it('borrowed or returned money comes in, given money goes out', async () => {
    const kinds = async (t: string) => { const s = store(); await say(s, t); const x = s.txRows[1]; return [x.kind, s.categoryRows.find((c) => c.id === x.category_id)?.name] }
    for (const t of ['взял в долг у пети 100 баксов', '+100$ взял в долг у пети', 'занял у саши 50$', 'мне вернули долг 20$']) expect(await kinds(t)).toEqual(['income', 'Прочий доход'])
    for (const t of ['отдал долг пете 100$', 'долг саше 300', 'вернул пете 100$ долга', 'дал в долг пете 20$']) expect((await kinds(t))[0]).toBe('expense')
  })
  it('the AI drops the word «долг»: it is put back into the note', async () => {
    const s = store()
    await ask(s, 'вернул пете 100$ долга', ai({ records: [{ kind: 'expense', amount: 100, currency: 'USD', category: 'Прочее', account: null, days_ago: 0, note: 'Петя' }] }))
    expect(s.txRows[1].note).toBe('Петя долг')
    expect(await say(s, 'сколько я должен пете')).toContain('Отдал: $100')
  })
  const rows = [
    tx('2026-10-05', 100, 'взял в долг у пети', { kind: 'income' }), tx('2026-10-12', 60, 'отдал долг пете'),
    tx('2026-10-13', 300, 'матрас', { category_id: 'debt' }), tx('2026-10-14', 9, 'долгая дорога'),
  ]
  const withDebts = () => {
    const s = store(...rows)
    s.categoryRows = [...s.categoryRows, { ...cat('Прочее'), id: 'debt', name: 'Долг' }]
    return s
  }
  it('all of them', async () => {
    expect(await say(withDebts(), 'долги')).toBe(
      'Взял в долг: $100\n• 5 октября · $100 · взял в долг у пети\n\nОтдал: $360\n• 12 октября · $60 · отдал долг пете\n• 13 октября · $300 · матрас\n\nПо человеку: «сколько я должен саше»')
    expect(await say(store(), 'мои долги')).toContain('Долгов не записано')
  })
  it('one person: what is left', async () => {
    const s = withDebts()
    expect(await say(s, 'сколько я должен пете?')).toBe('Долг, «пете»\nВзял: $100\nОтдал: $60\nОсталось отдать: $40')
    s.txRows.push(tx('2026-10-20', 40, 'долг петя'))
    expect(await say(s, 'сколько я должен Пете')).toContain('✅ Всё отдано')
    expect(await say(s, 'сколько я должен ване')).toBe('Записей о долге «ване» нет')
  })
})
