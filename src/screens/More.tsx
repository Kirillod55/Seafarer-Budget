import type { CSSProperties } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { alive } from '@shared/alive.ts'
import { localDate } from '@shared/dates.ts'
import { live } from '../db/local.ts'
import { useApp } from '../context.tsx'
import { useDesk } from '../desk/layout.ts'
import { NavBar } from '../nav/NavBar.tsx'
import { useNav } from '../nav/Navigator.tsx'
import { Archive, ChevronRight, CreditCard, Gauge, LogOut, Tag, type LucideIcon } from '../ui/icons.ts'
import { AboutSection } from './more/AboutSection.tsx'
import { AppearanceSection } from './more/AppearanceSection.tsx'
import { TrayRow } from './more/TrayRow.tsx'
import { BudgetSection } from './more/BudgetSection.tsx'
import { CurrenciesSection } from './more/CurrenciesSection.tsx'
import { BackupSection, ModeSection, ReconcileSection } from './more/DataSection.tsx'
import { BotSection, PartnerSection } from './more/PartnerSection.tsx'
import { WipeSection } from './more/WipePanel.tsx'
import { SGroup, SRow } from './more/common.tsx'
import './record.css'
import './goals.css'
import './more/more.css'

type MenuScreen = 'limits' | 'accounts' | 'cats' | 'archive'

const MENU: { screen: MenuScreen; label: string; icon: LucideIcon; color: string }[] = [
  { screen: 'limits', label: 'Лимиты', icon: Gauge, color: 'var(--act-arch)' },
  { screen: 'accounts', label: 'Счета', icon: CreditCard, color: 'var(--anchor)' },
  { screen: 'cats', label: 'Категории', icon: Tag, color: 'var(--accent-text)' },
  { screen: 'archive', label: 'Архив', icon: Archive, color: 'var(--act-edit)' },
]

/**
 * «Ещё» (spec §4, §9, §10; prototype v60 more()): the landing budget, the menu of deeper screens («Архив · N»),
 * the theme, the second person and the bot, the accounts mode, currencies, «Сверка», the backup with «Загрузить из CSV»,
 * «Удаление данных», then «Выйти».
 * Every setting is saved on its own: `repo.put('settings', { id, field })`.
 */
export function More({ onSignOut }: { onSignOut(): void }) {
  const { db, now } = useApp()
  const nav = useNav()
  // PC: the same screen is «Настройки», and its links to Лимиты / Счета / Категории / Архив are in the menu instead
  const desk = useDesk()
  const title = desk ? 'Настройки' : 'Ещё'
  const data = useLiveQuery(async () => {
    const [settings, txs, rates, moves, goals, accounts, categories] = await Promise.all([
      db.settings.filter(alive).first(),
      live(db.transactions),
      db.fx_rates.toArray(),
      live(db.goal_moves),
      live(db.goals),
      live(db.accounts),
      live(db.categories),
    ])
    return { settings, txs, rates, moves, goals, accounts, categories }
  }, [db])

  if (!data)
    return (
      <>
        <NavBar title={title} />
        <p className="muted loading">Загрузка…</p>
      </>
    )
  const { settings, txs, rates, moves, goals, accounts, categories } = data
  if (!settings)
    return (
      <>
        <NavBar title={title} />
        <p className="muted pad">Сначала завершите настройку</p>
      </>
    )

  const today = localDate(now(), settings.timezone)
  // everything put away (spec §4 «Ещё → Архив»): records, goals, categories and accounts; binned rows are not here
  const archived = [txs, goals, categories, accounts].reduce((n, rows) => n + rows.filter((r) => r.archived).length, 0)

  // PC: Windows «Параметры» — the prototype's groups of rows (moreDesk)
  if (desk)
    return (
      <>
        <NavBar title={title} />
        <div className="more">
          <SGroup title="Бюджет до посадки">
            <BudgetSection settings={settings} txs={txs} rates={rates} moves={moves} goals={goals} accounts={accounts} today={today} />
          </SGroup>
          <SGroup title="Оформление и счета">
            <AppearanceSection />
            <TrayRow />
            <ModeSection settings={settings} />
          </SGroup>
          <SGroup title="Валюты">
            <CurrenciesSection settings={settings} />
          </SGroup>
          <SGroup title="Telegram-бот">
            <PartnerSection settings={settings} />
            <BotSection settings={settings} />
          </SGroup>
          <SGroup title="Данные">
            <ReconcileSection settings={settings} accounts={accounts} txs={txs} rates={rates} today={today} />
            <BackupSection today={today} partnerName={settings.partner_name} />
            <WipeSection settings={settings} today={today} />
            <SRow icon={LogOut} color="#FF3B30" title="Выйти из аккаунта">
              <button type="button" className="fbtn danger" onClick={onSignOut}>
                Выйти
              </button>
            </SRow>
          </SGroup>
          <SGroup title="О программе">
            <AboutSection />
          </SGroup>
        </div>
      </>
    )

  return (
    <>
      <NavBar title={title} />
      <div className="more">
        <BudgetSection settings={settings} txs={txs} rates={rates} moves={moves} goals={goals} accounts={accounts} today={today} />

        <div className="group menu">
          {MENU.map(({ screen, label, icon: Icon, color }) => {
            const count = screen === 'archive' && archived > 0 ? archived : 0
            return (
              <button
                key={screen}
                type="button"
                aria-label={count ? `${label} · ${count}` : undefined}
                onClick={() => nav.push({ tab: 'more', screen })}
              >
                <span className="ic" style={{ '--c': color } as CSSProperties} aria-hidden="true">
                  <Icon strokeWidth={2} />
                </span>
                {label}
                {count > 0 && <span className="mcount num">{count}</span>}
                <span className={`chev${count ? ' after' : ''}`} aria-hidden="true">
                  <ChevronRight strokeWidth={2.2} />
                </span>
              </button>
            )
          })}
        </div>

        <AppearanceSection />
        <PartnerSection settings={settings} />
        <BotSection settings={settings} />
        <ModeSection settings={settings} />
        <CurrenciesSection settings={settings} />
        <ReconcileSection settings={settings} accounts={accounts} txs={txs} rates={rates} today={today} />
        <BackupSection today={today} partnerName={settings.partner_name} />
        <WipeSection settings={settings} today={today} />

        <button type="button" className="btn-gray danger msignout" onClick={onSignOut}>
          Выйти
        </button>
        <p className="label mver">{`Версия ${__APP_VERSION__}`}</p>
      </div>
    </>
  )
}
