// The ten replies fixed after the review of 2026-12-29, and the four additions.
import { describe, expect, it } from 'vitest'
import { asMessage, buttons, cat, cb, MemStore, msg, PARTNER, run, seedTx, SETTINGS, textOf } from './testkit.ts'
import type { Account } from '../types.ts'

const acc = (id: string, name: string, sort: number): Account => ({ id, deleted: false, name, aliases: [], is_default: sort === 0, archived: false, sort })
const CAR = { id: 'g1', deleted: false, deleted_at: null, deleted_batch: null, name: 'Машина', target_usd: 5000, deadline: '2027-06-30' as string | null, archived: false }
const move = (amount_usd: number, date = '2026-10-02') => ({ id: `m${amount_usd}`, deleted: false, goal_id: 'g1', amount_usd, date, note: '', author: 'owner' as const, source: 'app' as const, created_at: `${date}T00:00:00Z` })
function store(): MemStore {
  const s = new MemStore()
  s.settingsRow = { ...SETTINGS, accounts_mode: 'multi', partner_name: 'Маша', reserve_usd: 1000, next_contract_date: '2026-12-20' }
  s.accountRows = [acc('acc1', 'Основной', 0), acc('acc2-cash-0000', 'Наличные', 1)]
  s.txRows = [
    seedTx({ kind: 'income', amount: 5000, amount_usd: 5000, date: '2026-10-01' }),
    seedTx({ amount: 412, currency: 'UAH', amount_usd: 10, date: '2026-10-20', category_id: cat('Продукты').id, note: 'Сильпо' }),
    seedTx({ amount: 60, amount_usd: 60, date: '2026-09-18', category_id: cat('Продукты').id }),
  ]
  return s
}
const say = async (s: MemStore, t: string) => textOf(await run(s, msg(t)))

describe('reports understand the question', () => {
  it('«в сентябре», «в прошлом месяце» are that month', async () => {
    const s = store()
    expect(await say(s, 'сколько потратил в сентябре')).toContain('Итого за сентябрь: $60')
    expect(await say(s, 'траты в прошлом месяце')).toContain('Итого за сентябрь: $60')
    expect(await say(s, 'сколько потратил на продукты в сентябре')).toContain('Продукты за сентябрь: $60')
  })
  it('earned and set aside', async () => {
    const s = store()
    s.goalRows = [CAR]
    s.moveRows = [move(200)]
    expect(await say(s, 'сколько я заработал')).toBe('Доходы за октябрь: $5,000 · 1 запись')
    expect(await say(s, 'сколько заработал в сентябре')).toBe('Доходы за сентябрь: $0')
    expect(await say(s, 'сколько отложил')).toBe('Отложено в цели: $200\n🎯 Машина: $200')
    s.moveRows = []
    expect(await say(s, 'сколько отложил')).toBe('В цели пока ничего не отложено')
  })
  it('«еда» is groceries and cafés together', async () => {
    const s = store()
    s.txRows.push(seedTx({ amount: 30, amount_usd: 30, category_id: cat('Кафе и рестораны').id }), seedTx({ amount: 7, amount_usd: 7, category_id: cat('Подарки').id }))
    expect(await say(s, 'сколько потратил на еду')).toBe('🍽 Еда за октябрь: $40 · 2 записи')
  })
  it('a word nobody wrote: says so instead of $0', async () => {
    expect(await say(store(), 'сколько потратил на бензин')).toBe('Трат «бензин» за октябрь не нашёл')
  })
})

describe('records', () => {
  it('«завтра» is refused, not written as today', async () => {
    const s = store()
    for (const t of ['кофе 80 завтра', 'кофе 80 послезавтра', 'кофе 80 завтра\nтакси 100']) expect(await say(s, t)).toContain('Не записываю в будущее')
    expect(s.txRows).toHaveLength(3)
  })
  it('an account that does not exist is named; ordinary words are not', async () => {
    expect(await say(store(), 'такси 100 с привата')).toContain('Не нашёл счёт «привата» — записал на Основной')
    expect(await say(store(), 'такси 100 с привата, кофе 50')).toContain('Не нашёл счёт «привата» — записал на Основной')
    for (const t of ['пицца 300 с сыром', 'приватный урок 500', 'кофе 80']) expect(await say(store(), t)).not.toContain('Не нашёл счёт')
    const single = store()
    single.settingsRow!.accounts_mode = 'single'
    expect(await say(single, 'такси 100 с привата')).not.toContain('Не нашёл счёт')
  })
})

describe('/undo keeps the record for 24 h', () => {
  it('«Вернуть» and «верни удалённое» bring it back', async () => {
    for (const how of ['button', 'words']) {
      const s = store()
      await run(s, msg('кофе 80'))
      const r = await run(s, msg('/undo'))
      expect(textOf(r)).toMatch(/^Удалено: /)
      expect(s.txRows.at(-1)).toMatchObject({ deleted: false })
      expect(s.txRows.at(-1)!.deleted_at).toBeTruthy()
      if (how === 'button') await run(s, cb(buttons(r)[0].callback_data, asMessage(r[0])))
      else await run(s, msg('верни удалённое'))
      expect(s.txRows.at(-1)!.deleted_at).toBeNull()
    }
  })
  it('a second /undo takes the record before, it does not bring the first back', async () => {
    const s = store()
    await run(s, msg('кофе 80'))
    await run(s, msg('такси 100'))
    await run(s, msg('отмени'))
    await run(s, msg('отмени'))
    expect(s.txRows.slice(-2).every((t) => t.deleted_at !== null)).toBe(true)
    expect(await say(s, 'отмени')).toBe('Нечего отменять')
  })
  it('Masha restores her own', async () => {
    const s = store()
    await run(s, msg('кофе 80', PARTNER))
    const r = await run(s, msg('/undo', PARTNER))
    await run(s, cb(buttons(r)[0].callback_data, asMessage(r[0]), PARTNER))
    expect(s.txRows.at(-1)!.deleted_at).toBeNull()
  })
})

describe('transfers, exchanges and goals show what is left', () => {
  it('transfer: both balances, a warning below zero', async () => {
    expect(await say(store(), 'перевёл 200$ с основного на наличные')).toBe('🔁 Основной → Наличные · $200\nОсновной: $4,740 − ₴412 ≈ $4,730\nНаличные: $200')
    expect(await say(store(), 'перевёл 99999$ с основного на наличные')).toContain('⚠️ На счёте «Основной» не хватает $95,069')
  })
  it('exchange: the balance of the account', async () => {
    expect(await say(store(), 'поменял 100$ на 4100 грн')).toBe('💱 $100 → ₴4,100 · курс 41.00 (НБУ 41.20)\nОсновной: $4,840 + ₴3,688 ≈ $4,930')
  })
  it('goal: a warning over the free money, a cut withdrawal is said', async () => {
    const s = store()
    s.goalRows = [CAR]
    s.moveRows = [move(200)]
    expect(await say(s, 'цель машина 500$')).not.toContain('⚠️')
    expect(await say(s, 'цель машина 9000$')).toContain('⚠️ Свободных денег было только $3,230')
    const t = store()
    t.goalRows = [CAR]
    t.moveRows = [move(200)]
    expect(await say(t, 'цель машина -500$')).toContain('Забрал $200 — больше на цели не было')
    expect(await say(store(), 'цель дом 100$')).toContain('новая цель')
  })
})

describe('readable reports', () => {
  it('/left by lines, the days agree with «сколько до посадки»', async () => {
    expect(await say(store(), '/left')).toBe('Сегодня можно ещё $64.43\nБаланс: $4,930\nПосадка: 20 декабря, через 60 дней\nЗапас: $1,000')
    expect(await say(store(), 'сколько до посадки')).toBe('До посадки 60 дней — 20 декабря')
  })
  it('/balance: signs, an empty account, one currency said once', async () => {
    const s = store()
    expect(await say(s, '/balance')).toContain('Основной: $4,940 − ₴412 ≈ $4,930\nНаличные: $0\nВсего ≈ $4,930')
    s.settingsRow!.accounts_mode = 'single'
    s.accountRows = [s.accountRows[0]]
    s.txRows = [s.txRows[0]]
    expect(await say(s, '/balance')).toContain('Сколько денег\nВсего $5,000\n')
  })
  it('/goals: the deadline, what it needs, and whether the pace is enough', async () => {
    const s = store()
    s.goalRows = [CAR]
    s.moveRows = [move(200)]
    expect(await say(s, '/goals')).toBe('🎯 Машина: $200 из $5,000 (4%)\nСрок 30 июня 2027: нужно $579 в месяц\n⚠️ Как сейчас — успеешь только к сентябрю 2032')
    s.moveRows = [move(4000)]
    expect(await say(s, '/goals')).toContain('✅ Успеваешь: наберётся к ноябрю 2026')
    s.goalRows = [{ ...CAR, deadline: null }]
    expect(await say(s, '/goals')).toContain('Наберётся к ноябрю 2026')
    s.moveRows = [move(5000)]
    expect(await say(s, '/goals')).toContain('✅ Собрано')
    s.goalRows = [{ ...CAR, deadline: '2026-10-01' }]
    s.moveRows = []
    expect(await say(s, '/goals')).toContain('Срок вышел 1 октября')
  })
})

describe('plain words', () => {
  it('hello, thanks, one goal', async () => {
    const s = store()
    s.goalRows = [CAR, { ...CAR, id: 'g2', name: 'Отпуск' }]
    expect(await say(s, 'Привет!')).toContain('Привет')
    expect(await say(s, 'спасибо')).toContain('Пожалуйста')
    const g = await say(s, 'цель машина')
    expect(g).toContain('🎯 Машина')
    expect(g).not.toContain('Отпуск')
    await say(s, 'цель машина сотка') // slang for an amount: still a deposit
    expect(s.moveRows).toHaveLength(1)
  })
  it('switches in his own words; «сводку» alone could be either: the settings', async () => {
    const s = store()
    await run(s, msg('не присылай курс'))
    expect(s.settingsRow!.rates_daily_owner).toBe(false)
    await run(s, msg('присылай утреннюю сводку'))
    expect(s.settingsRow!.rates_daily_owner).toBe(true)
    await run(s, msg('присылай вечернюю сводку'))
    expect(s.settingsRow!.daily_summary_owner).toBe(true)
    expect(await say(s, 'не присылай сводку')).toContain('Настройки бота')
  })
})

describe('additions', () => {
  it('«почему столько»: the sum step by step, by words and by the button of /left', async () => {
    const s = store()
    s.goalRows = [CAR]
    s.moveRows = [move(200)]
    const want = 'Как посчитано:\nБаланс на утро: $4,930\n− цели: $200\n− запас: $1,000\n= свободно: $3,730\n÷ 61 день до посадки, считая сегодня\n= $61.15 в день\nПотрачено сегодня: $0\nОсталось на сегодня: $61.15'
    for (const t of ['почему столько', 'Почему у меня свободно 136 долларов?', 'как посчитал']) expect(await say(s, t)).toBe(want)
    const left = await run(s, msg('/left'))
    const b = buttons(left).find((x) => x.text === 'Как посчитано')!
    expect(textOf(await run(s, cb(b.callback_data, asMessage(left[0]))))).toContain(want)
    s.settingsRow!.next_contract_date = null
    expect(await say(s, 'почему столько')).toContain('Укажи дату посадки')
  })
  it('the biggest expenses of the month', async () => {
    const s = store()
    expect(await say(s, 'самая большая трата')).toBe('Самые большие траты за октябрь:\n1) 🛒 Продукты · ₴412 ($10) · Основной · вчера · Сильпо')
    s.txRows = []
    expect(await say(s, 'самые большие траты')).toBe('За октябрь трат нет')
  })
})
