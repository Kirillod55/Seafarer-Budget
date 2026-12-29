// Routing a text message: slash commands, commands in plain words (spec §10), the phrases of groups 1–7,
// category creation, deleting; anything else is a record. A message with an amount is always a record
// unless a phrase pattern claims it first.
import { fuzzyAccount, normalize } from '../parser.ts'
import { AI_FAILED, aiAnswer, COMMAND_BUTTONS, rulesUnsure } from './ai.ts'
import { createCategory, CREATE_RE } from './categories.ts'
import { clearPhrase, deleteByDescription, restoreLatest, startClear } from './clear.ts'
import * as cmd from './commands.ts'
import { accountLine, isMulti, load, send } from './ctx.ts'
import { ping } from './ping.ts'
import type { Ctx } from './ctx.ts'
import { convert, CONVERT_RE, exchange, EXCHANGE_RE, rate, RATE_RE, reconcile, RECONCILE_RE, transfer, TRANSFER_RE } from './money.ts'
import { accountDelete, ACCOUNT_DELETE_RE, PREF_RE, prefPhrase, ACCOUNTS_RE, createAccounts, RATES_TOGGLE_RE, ratesToggle, settingsMenu, SUMMARY_RE, summaryToggle } from './prefs.ts'
import { GOAL_WORDS_RE, goalByName, goalWords, writeRecords } from './records.ts'
import { DEBT_RE_WHO, debts, subs } from './recurring.ts'
import { report, REPORT_RE, search, SEARCH_RE } from './reports.ts'
import { helpText, IN_APP, ONLY_OWNER_CATEGORIES, SHORT_HELP } from './texts.ts'
import type { BotReply } from './types.ts'

export type Command = 'start' | 'help' | 'today' | 'week' | 'month' | 'left' | 'undo' | 'balance' | 'goals' | 'limits' |
  'export' | 'settings' | 'clear' | 'last' | 'ping' | 'currency' | 'why' | 'top' | 'subs' | 'debts'

const SLASH = /^\/(start|help|today|week|month|left|undo|balance|goals|limits|export|settings|clear|last|ping|currency)(?:@\w+)?(?:\s|$)/

const FILLERS = /(?<![\p{L}\d])(ээ+|эм+|слушай|пожалуйста|пж|плиз|а|ну|скажи|подскажи)(?![\p{L}\d])/gu
const PHRASES: [RegExp, Command][] = [
  [/^(сделай проверку|проверь связь|проверь базу|жива ли база|база жива|ты тут|ты здесь|работаешь|вс[её] работает|пинг|проверка|ping)$/, 'ping'],
  [/^(что сегодня|сколько потратил сегодня|сколько потратила сегодня|траты за сегодня|сегодня)$/, 'today'],
  [/^(итог месяца|сколько за месяц|отч[её]т|месяц|(на что|куда) (я |мы |у меня )*(больше всего |чаще всего )?(трачу|тратим|уходят( все)? деньги|деньги уходят))$/, 'month'],
  [/^(сколько осталось|остаток|бюджет|сколько (я |мне |мы |ещё |еще |сегодня )*(могу|можем|можно)( ещё| еще| сегодня)*( потратить| тратить)( ещё| еще| сегодня| в день)*)$/, 'left'],
  [/^(отмени|отмена|удали последнее|верни как было)$/, 'undo'],
  [/^(помощь|что ты умеешь|как писать|как пользоваться|инструкция|help)$/, 'help'],
  [/^(сколько (у меня |всего |сейчас )*денег( на сч[её]тах| осталось| у меня| всего)*|что на сч[её]тах|(покажи |какой |мой |у меня )*баланс( по сч[её]там| на сч[её]тах| сч[её]тов)?)$/, 'balance'],
  [/^(покажи |какие |мои |у меня |есть )*подписки( у меня| есть)*$/, 'subs'],
  [/^(покажи |какие |мои |у меня |есть )*долги( у меня| есть)*$/, 'debts'],
  [/^(как цели|цели)$/, 'goals'],
  [/^(как лимиты|лимиты)$/, 'limits'],
  [/^(пришли выгрузку|выгрузка|экспорт|выгрузи)$/, 'export'],
  [/^(настройки|настройки бота)$/, 'settings'],
  [/^(за неделю|траты за неделю|сколько за неделю|неделя)$/, 'week'],
  [/^(очисти историю)$/, 'clear'],
  [/^(почему (у меня |сегодня |так )*(столько|мало|много|можно|осталось|свободно)( .*)?|как (ты )?(это )?(посчитал|посчитано|считаешь)|откуда (эта )?(цифра|сумма|столько))$/, 'why'],
  [/^(какая |покажи )?(самая большая трата|самые большие траты|большие траты|крупные траты|топ трат)( за месяц)?$/, 'top'],
  // any way of asking for the rates, typed or spoken; plain «курс» and «курс доллара» stay the official rate (money.ts)
  [/^(?!курс( (доллара|евро|лея))?$)(какой|какие|покажи|пришли|дай|узнай|что с|что там с)? ?(сейчас |сегодня |текущий |текущие |нынешний )?курс(ы|ом)?( валют| валюты)?( доллара| евро| лея| доллара и евро)?( на)?( сейчас| сегодня| сегодняшний| данный момент)?$/, 'currency'],
  [/^(сколько стоит|сколько сейчас стоит|почем|почём|какая цена) (сейчас |сегодня )?(доллар|евро|валюта|лей)( сейчас| сегодня)?$/, 'currency'],
]

/** A command from «/x» or plain words (fillers and punctuation ignored); null otherwise. */
export function commandOf(text: string): Command | null {
  const raw = text.trim().toLowerCase()
  const s = SLASH.exec(raw)
  if (s) return s[1] as Command
  const t = raw.replace(/[?!.,]/g, ' ').replace(FILLERS, ' ').replace(/\s+/g, ' ').trim()
  for (const [re, c] of PHRASES) if (re.test(t)) return c
  return null
}

export async function runCommand(ctx: Ctx, c: Command): Promise<BotReply[]> {
  switch (c) {
    case 'start': return [send(ctx, helpText(ctx, true), undefined, { html: true })]
    case 'help': return [send(ctx, helpText(ctx), undefined, { html: true })]
    case 'today': return cmd.today(ctx)
    case 'week': return cmd.week(ctx)
    case 'month': return cmd.month(ctx)
    case 'left': return cmd.left(ctx)
    case 'undo': return cmd.undo(ctx)
    case 'balance': return cmd.balance(ctx)
    case 'goals': return cmd.goals(ctx)
    case 'limits': return cmd.limits(ctx)
    case 'export': return cmd.exportCsv(ctx)
    case 'settings': return settingsMenu(ctx)
    case 'clear': return startClear(ctx)
    case 'last': return search(ctx, '/last')
    case 'ping': return ping(ctx, ctx.pingInfo)
    case 'currency': return cmd.currency(ctx)
    case 'why': return cmd.why(ctx)
    case 'top': return cmd.top(ctx)
    case 'subs': return subs(ctx)
    case 'debts': return debts(ctx)
  }
}


/**
 * Route one text. `confirmed` is true when a «Сохранить» button re-reads the text.
 * Returns null when nothing understood it (stage 5 then asks the AI).
 */
const POLITE = /^\s*(ты\s+)?(можешь|сможешь|можно|пожалуйста|будь добр|будь добра|прошу)[,\s]+(ли\s+)?/iu

/** «сколько денег на монобанке», «баланс наличные»; the rest of the text names the account. */
const ONE_ACCOUNT_RE = /^(сколько (у меня |сейчас )*(денег|осталось|лежит)( лежит| осталось| у меня)* (на|в)|(покажи )?баланс( на| в)?)( сч[её]т[еау]?)? /

const ACCOUNT_AND_MORE = /^\S+\s+(мне\s+)?(новый\s+|новые\s+)?сч[её]т.*(?<!\p{L})(и|потом|затем)\s.*\d/u

export async function route(ctx: Ctx, text: string, confirmed = false): Promise<BotReply[] | null> {
  // «можешь создать…», «пожалуйста, добавь…» mean the same as the plain request
  text = text.replace(POLITE, '')
  const c = commandOf(text)
  if (c) return runCommand(ctx, c)
  const t = normalize(text).replace(/[?!]+$/, '')
  // «создай счёт Кэш и закинь 300 на Монобанк» is two actions, not an account with a long name
  if (ctx.ai && !confirmed && ACCOUNT_AND_MORE.test(t)) {
    const r = await aiAnswer(ctx, text)
    if (r) return r
  }
  if (ACCOUNTS_RE.test(t)) return createAccounts(ctx, text, confirmed)
  if (/^(вс[её]|остатки?|баланс)( на них)? (по нулям|на нуле|ноль|нулевой|нулевые)$/.test(t)) return [send(ctx, 'Хорошо, новые счета начинаются с нуля')]

  const plain = t.replace(/[.,!)]+$/, '')
  if (/^(привет|здравствуй|здравствуйте|доброе утро|добрый день|добрый вечер)$/.test(plain)) return [send(ctx, 'Привет! Напиши трату, например: кофе 80', COMMAND_BUTTONS)]
  if (/^(спасибо|спс|благодарю|большое спасибо|спасибо большое)$/.test(plain)) return [send(ctx, 'Пожалуйста!')]
  if (/^цель\s/.test(plain)) {
    const snap = await load(ctx)
    const goal = goalByName(snap, plain.slice(5))
    if (goal) return [send(ctx, `${cmd.goalText(ctx, snap, goal)}\nОтложить: «цель ${goal.name.toLowerCase()} 100$»`)]
  }

  if (CREATE_RE.test(t)) return createCategory(ctx, text)
  if (/^(удали|убери)\s+категорию(?![\p{L}\d])/u.test(t) && ctx.author !== 'owner') return [send(ctx, ONLY_OWNER_CATEGORIES)]
  if (/^(удали|убери|архивируй)\s+(категорию|цель)(?![\p{L}\d])/u.test(t)) return [send(ctx, IN_APP)]
  if (ACCOUNT_DELETE_RE.test(t)) return accountDelete(ctx, text)
  if (/^верни (удал[её]нное|вс[её])/.test(t)) return restoreLatest(ctx)
  const clear = clearPhrase(text)
  if (clear) return startClear(ctx, clear.scope, clear.kind)
  // «убери лимит на кафе» is a settings phrase (group 5), not a record to delete
  if (/^(удали|убери|сотри)\s/.test(t) && !/^(удали|убери) лимит/.test(t)) return deleteByDescription(ctx, text)
  if (SUMMARY_RE.test(t)) return summaryToggle(ctx, text)
  if (RATES_TOGGLE_RE.test(t)) return ratesToggle(ctx, text)
  // two messages could be meant (rates at 8:00, the day's total in the evening): show both switches
  if (/^(присылай|включи|выключи|не присылай|отключи) сводк[уи]$/.test(t)) return settingsMenu(ctx)
  if (/^сколько (дней )?до посадки/.test(t)) return cmd.daysToLanding(ctx)
  if (PREF_RE.test(t)) return prefPhrase(ctx, text, confirmed)
  if (GOAL_WORDS_RE.test(t)) return goalWords(ctx, plain)
  if (/^напомни(?!\p{L})/u.test(t)) return [send(ctx, 'Напоминать по просьбе не умею. О подписках и интернете скажу сам: утром за день до списания')]
  if (TRANSFER_RE.test(t + ' ')) return transfer(ctx, text)
  if (EXCHANGE_RE.test(t + ' ')) return exchange(ctx, text)
  if (RATE_RE.test(t)) return rate(ctx, text)
  if (CONVERT_RE.test(t)) {
    const r = await convert(ctx, text)
    if (r) return r
  }
  if (RECONCILE_RE.test(t + ' ')) {
    const r = await reconcile(ctx, text, confirmed)
    if (r) return r
  }
  if (SEARCH_RE.test(t)) return search(ctx, text)
  if (DEBT_RE_WHO.test(plain)) return debts(ctx, plain)
  if (ONE_ACCOUNT_RE.test(plain) && isMulti(ctx.settings)) {
    const snap = await load(ctx)
    const found = fuzzyAccount(plain.replace(ONE_ACCOUNT_RE, '').split(' '), snap, new Map())
    const account = found && 'id' in found ? snap.accounts.find((a) => a.id === found.id) : undefined
    if (account) return [send(ctx, accountLine(ctx, snap, account))]
  }
  if (REPORT_RE.test(t) && !/^сколько \d/.test(t)) {
    const r = await report(ctx, text)
    if (r) return r
  }
  if (ctx.ai && (await rulesUnsure(ctx, text))) {
    const r = await aiAnswer(ctx, text)
    if (r) return r
  }
  const w = await writeRecords(ctx, text)
  if (w) return w
  if (ctx.ai) return (await aiAnswer(ctx, text)) ?? [send(ctx, AI_FAILED, COMMAND_BUTTONS)]
  return null
}

/** A text nothing understood: the short hint (looks like a record) or the help. */
export function fallback(ctx: Ctx, text: string): BotReply[] {
  const words = normalize(text).split(' ').filter((w) => /\p{L}/u.test(w))
  return words.length > 0 && words.length <= 4 ? [send(ctx, SHORT_HELP)] : [send(ctx, helpText(ctx), undefined, { html: true })]
}
