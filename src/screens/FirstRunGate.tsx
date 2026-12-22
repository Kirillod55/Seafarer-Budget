import { hideSplash } from '../ui/splash.ts'
import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { useApp } from '../context.tsx'
import { resolveStartup, type StartupState } from '../startup.ts'
import { Wizard } from './Wizard.tsx'

type GateState = StartupState | 'loading'

/** After login: decides between the app, the first-run wizard and «Нужен интернет» (R18). */
export function FirstRunGate({
  syncOnce,
  children,
}: {
  syncOnce: () => Promise<unknown>
  children: ReactNode
}) {
  const { db } = useApp()
  const [state, setState] = useState<GateState>('loading')

  const check = useCallback(async () => {
    setState('loading')
    setState(await resolveStartup(db, syncOnce))
  }, [db, syncOnce])

  useEffect(() => {
    void check()
  }, [check])

  useEffect(() => {
    if (state === 'need_internet' || state === 'wizard') hideSplash()
  }, [state])

  // under the launch screen at start; after signing in there is none, and the first sync can take long
  if (state === 'loading') {
    return (
      <main className="page narrow center">
        <p className="muted loading" role="status">
          Загружаю данные…
        </p>
      </main>
    )
  }
  if (state === 'need_internet') {
    return (
      <main className="page narrow center">
        <h1>Нужен интернет для первого запуска</h1>
        <p className="muted">Приложению нужно один раз загрузить твои данные. Подключись к сети и повтори.</p>
        <button type="button" className="btn-acc" onClick={() => void check()}>
          Повторить
        </button>
      </main>
    )
  }
  if (state === 'wizard') return <Wizard onDone={() => setState('ready')} />
  return <>{children}</>
}
