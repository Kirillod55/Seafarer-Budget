import { readFileSync } from 'node:fs'
import { useState } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NavBar } from './NavBar.tsx'
import { Navigator, depthOf, useNav, useRoute, type Route } from './Navigator.tsx'

type Nav = ReturnType<typeof useNav>
let nav: Nav

const TITLES: Record<Route['screen'], string> = {
  root: '',
  calendar: 'Календарь',
  records: 'Расходы',
  limits: 'Лимиты',
  accounts: 'Счета',
  cats: 'Категории',
  archive: 'Архив',
}
const TAB_TITLES = { home: 'Главная', report: 'Отчёт', goals: 'Цели', more: 'Ещё' } as const

/**
 * Stub screens: a NavBar with the route's title (none on «Календарь»), the screen's own route, a counter (local
 * state), a swipeable row, a field, a switch; the «Цели» root also has a menu open on it.
 */
function Stub({ route }: { route: Route }) {
  nav = useNav()
  const own = useRoute()
  const [count, setCount] = useState(0)
  const title = route.screen === 'root' ? TAB_TITLES[route.tab] : TITLES[route.screen]
  return (
    <>
      {route.screen !== 'calendar' && <NavBar back={route.screen === 'root' ? undefined : { label: 'Ещё' }} title={title} />}
      <p data-testid="own">{own.screen}</p>
      {route.tab === 'goals' && route.screen === 'root' && <div role="menu" aria-label="Меню" />}
      <button type="button" onClick={() => setCount((c) => c + 1)}>{`Счёт ${count}`}</button>
      <div data-swipe-row="" data-testid="row">
        строка
      </div>
      <input aria-label="Поле" />
      <button type="button" role="switch" aria-checked="false" aria-label="Тумблер" />
      <p data-testid="body">тело</p>
    </>
  )
}

function setup() {
  return render(<Navigator renderScreen={(route) => <Stub route={route} />} />)
}

/** The visible screen (lower ones stay mounted, hidden). */
const top = () => document.querySelector<HTMLElement>('.app > .screen:not(.below)')!
const inTop = () => within(top())
const heading = () => screen.getByRole('heading', { level: 1 }).textContent
const activeTab = () => screen.getByRole('button', { current: 'page' }).textContent
const toCats = () => {
  act(() => nav.switchTab('more'))
  act(() => nav.push({ tab: 'more', screen: 'cats' }))
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Navigator', () => {
  it('has four tabs «Главная · Отчёт · Цели · Ещё», opens on «Главная»', () => {
    setup()
    const tabs = screen.getByRole('navigation', { name: 'Разделы' })
    expect([...tabs.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Главная', 'Отчёт', 'Цели', 'Ещё'])
    expect(nav.route).toEqual({ tab: 'home', screen: 'root' })
    expect(activeTab()).toBe('Главная')
  })

  it('a tab tap switches to its root and highlights it', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Цели' }))
    expect(nav.route).toEqual({ tab: 'goals', screen: 'root' })
    expect(heading()).toBe('Цели')
    expect(activeTab()).toBe('Цели')
    expect(screen.getByRole('button', { name: 'Цели' }).className).toContain('active')
    // the grey bubble is under the third tab
    expect(screen.getByRole('navigation', { name: 'Разделы' }).style.getPropertyValue('--i')).toBe('2')
  })

  it('the bar leaves on a scroll down and comes back on a scroll up, a tap, a new screen; a sheet does not move it', () => {
    setup()
    const bar = screen.getByRole('navigation', { name: 'Разделы' })
    const away = () => bar.hasAttribute('data-away')
    const scroll = (y: number) => {
      vi.stubGlobal('scrollY', y)
      fireEvent.scroll(window)
    }
    scroll(8)
    expect(away()).toBe(false)
    scroll(200)
    expect(away()).toBe(true)
    scroll(195) // a tremble
    expect(away()).toBe(true)
    scroll(180)
    expect(away()).toBe(false)
    scroll(300)
    fireEvent.pointerUp(document.body)
    expect(away()).toBe(false)
    // a sheet pins the page: the window reads 0, then jumps back
    document.body.style.position = 'fixed'
    scroll(0)
    document.body.style.position = ''
    scroll(300)
    expect(away()).toBe(false)
    scroll(400)
    expect(away()).toBe(true)
    act(() => nav.switchTab('goals'))
    expect(away()).toBe(false)
  })

  it('push «Категории» from «Ещё» → back returns to «Ещё»', () => {
    setup()
    fireEvent.click(screen.getByRole('button', { name: 'Ещё' }))
    act(() => nav.push({ tab: 'more', screen: 'cats' }))
    expect(heading()).toBe('Категории')
    act(() => nav.back())
    expect(nav.route).toEqual({ tab: 'more', screen: 'root' })
    expect(heading()).toBe('Ещё')
  })

  it('the NavBar pill «‹ Ещё» (VoiceOver: «Назад, Ещё») goes back', () => {
    setup()
    act(() => nav.switchTab('more'))
    act(() => nav.push({ tab: 'more', screen: 'limits' }))
    const pill = screen.getByRole('button', { name: 'Назад, Ещё' })
    expect(pill.textContent).toBe('Ещё')
    fireEvent.click(pill)
    expect(heading()).toBe('Ещё')
  })

  it('«Расходы» from «Категории» go back to «Категории»; from «Отчёт» — to «Отчёт»', () => {
    setup()
    toCats()
    act(() => nav.push({ tab: 'more', screen: 'records', month: '2026-10', category: 'c1', from: 'cats' }))
    expect(heading()).toBe('Расходы')
    act(() => nav.back())
    expect(nav.route).toEqual({ tab: 'more', screen: 'cats' })

    act(() => nav.switchTab('report'))
    act(() => nav.push({ tab: 'report', screen: 'records', month: '2026-10', category: null, from: 'report' }))
    expect(activeTab()).toBe('Отчёт')
    act(() => nav.back())
    expect(nav.route).toEqual({ tab: 'report', screen: 'root' })
    expect(heading()).toBe('Отчёт')
  })

  it('back() on a tab root does nothing', () => {
    setup()
    act(() => nav.back())
    expect(nav.route).toEqual({ tab: 'home', screen: 'root' })
  })

  it('«Ещё» stays highlighted on limits, accounts, categories, archive and on «Расходы» from «Категории»', () => {
    setup()
    act(() => nav.switchTab('more'))
    for (const s of ['limits', 'accounts', 'cats', 'archive'] as const) {
      act(() => nav.push({ tab: 'more', screen: s }))
      expect(heading()).toBe(TITLES[s])
      expect(activeTab()).toBe('Ещё')
      act(() => nav.back())
    }
    act(() => nav.push({ tab: 'more', screen: 'cats' }))
    act(() => nav.push({ tab: 'more', screen: 'records', month: '2026-10', category: 'c1', from: 'cats' }))
    expect(activeTab()).toBe('Ещё')
  })

  it('depths: tabs 0; calendar, limits, accounts, categories, archive 1; «Расходы» 2', () => {
    expect(depthOf({ tab: 'home', screen: 'root' })).toBe(0)
    for (const s of ['calendar', 'limits', 'accounts', 'cats', 'archive'] as const) expect(depthOf({ tab: 'more', screen: s })).toBe(1)
    expect(depthOf({ tab: 'more', screen: 'records', month: '2026-10', category: 'c1', from: 'cats' })).toBe(2)
  })

  it('animates deeper as a push, back as a pop, between tabs as a lift', () => {
    setup()
    act(() => nav.switchTab('more'))
    expect(top().className).toContain('v-tab')
    act(() => nav.push({ tab: 'more', screen: 'cats' }))
    expect(top().className).toContain('v-push')
    act(() => nav.back())
    expect(top().className).toContain('v-pop')
  })

  it('a lower screen stays mounted, hidden and inert; its local state survives push and back', () => {
    setup()
    act(() => nav.switchTab('more'))
    fireEvent.click(inTop().getByRole('button', { name: 'Счёт 0' }))
    fireEvent.click(inTop().getByRole('button', { name: 'Счёт 1' }))
    const more = top()
    act(() => nav.push({ tab: 'more', screen: 'cats' }))
    expect(more.isConnected).toBe(true)
    expect(more.className).toContain('below')
    expect(more.hasAttribute('inert')).toBe(true)
    expect(more.getAttribute('aria-hidden')).toBe('true')
    expect(screen.queryByRole('button', { name: 'Счёт 2' })).toBeNull() // hidden from the accessibility tree
    act(() => nav.back())
    expect(top()).toBe(more) // the same element, not a fresh copy
    expect(inTop().getByRole('button', { name: 'Счёт 2' })).toBeTruthy()
  })

  it('back restores the scroll position of the page below, deeper than the viewport', () => {
    setup()
    act(() => nav.switchTab('more'))
    window.scrollTo(0, 2400)
    act(() => nav.push({ tab: 'more', screen: 'cats' }))
    expect(window.scrollY).toBe(0) // the new screen starts at the top
    const below = document.querySelector<HTMLElement>('.screen.below')!
    expect(below.scrollTop).toBe(2400) // and the page underneath keeps showing its spot (for the back swipe)
    act(() => nav.back())
    expect(window.scrollY).toBe(2400)
  })

  it('tapping the current tab from a deeper screen returns to its root with its scroll', () => {
    setup()
    act(() => nav.switchTab('more'))
    window.scrollTo(0, 900)
    act(() => nav.push({ tab: 'more', screen: 'cats' }))
    act(() => nav.push({ tab: 'more', screen: 'records', month: '2026-10', category: 'c1', from: 'cats' }))
    fireEvent.click(screen.getByRole('button', { name: 'Ещё' }))
    expect(nav.route).toEqual({ tab: 'more', screen: 'root' })
    expect(document.querySelectorAll('.app > .screen')).toHaveLength(1)
    expect(window.scrollY).toBe(900)
  })

  it('each mounted screen reads its own route with useRoute(); useNav().route is the top one', () => {
    setup()
    act(() => nav.switchTab('more'))
    act(() => nav.push({ tab: 'more', screen: 'cats' }))
    act(() => nav.push({ tab: 'more', screen: 'records', month: '2026-10', category: 'c1', from: 'cats' }))
    const own = [...document.querySelectorAll('.app > .screen')].map((el) => el.querySelector('[data-testid="own"]')!.textContent)
    expect(own).toEqual(['root', 'cats', 'records'])
    expect(nav.route.screen).toBe('records')
  })

  it('focuses the screen itself when it has no title', () => {
    setup()
    act(() => nav.push({ tab: 'home', screen: 'calendar' }))
    expect(document.activeElement).toBe(top())
  })

  it('moves focus to the new screen’s title on push and back', () => {
    setup()
    act(() => nav.switchTab('more'))
    act(() => nav.push({ tab: 'more', screen: 'archive' }))
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Архив' }))
    act(() => nav.back())
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'Ещё' }))
  })
})

describe('back swipe', () => {
  // Reduce Motion: the spring lands on its target at once, so the test does not wait for frames.
  const reduceMotion = () => vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q }))
  const fakeFrames = () => vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] })
  const tx = (el: HTMLElement) => Number(/translateX\((-?[\d.]+)px\)/.exec(el.style.transform)?.[1] ?? 0)
  const pause = () => new Promise((r) => setTimeout(r, 20))
  const at = (x: number, y = 300) => [{ clientX: x, clientY: y }]

  function swipe(el: Element, fromX: number, toX: number) {
    fireEvent.touchStart(el, { touches: at(fromX) })
    fireEvent.touchMove(el, { touches: at(fromX + 20, 302) })
    fireEvent.touchMove(el, { touches: at(toX, 305) })
    fireEvent.touchEnd(el, { touches: [], changedTouches: at(toX, 305) })
  }

  it('a swipe right over 60 % of the width goes back', async () => {
    reduceMotion()
    setup()
    toCats()
    swipe(inTop().getByTestId('body'), 60, 60 + window.innerWidth * 0.6)
    await waitFor(() => expect(nav.route).toEqual({ tab: 'more', screen: 'root' }))
    expect(heading()).toBe('Ещё')
  })

  it('a committed swipe never shows the page below hidden while the dragged page is off-screen', async () => {
    reduceMotion()
    setup()
    toCats()
    const dragged = top()
    const below = document.querySelector<HTMLElement>('.screen.below')!
    let blank = false
    const watch = new MutationObserver(() => {
      const offScreen = dragged.isConnected && tx(dragged) > 0
      const hidden = below.classList.contains('below') && !below.classList.contains('peek')
      if (offScreen && hidden) blank = true
    })
    watch.observe(document.body, { subtree: true, attributes: true, childList: true })
    swipe(inTop().getByTestId('body'), 60, 60 + window.innerWidth * 0.6)
    await waitFor(() => expect(nav.route.screen).toBe('root'))
    await pause()
    watch.disconnect()
    expect(blank).toBe(false)
    expect(top()).toBe(below)
    expect(below.style.transform).toBe('')
  })

  it('reveals the mounted page below while dragging, and hides it again when cancelled', async () => {
    reduceMotion()
    setup()
    toCats()
    const below = document.querySelector<HTMLElement>('.screen.below')!
    const body = inTop().getByTestId('body')
    fireEvent.touchStart(body, { touches: at(60) })
    fireEvent.touchMove(body, { touches: at(80) })
    fireEvent.touchMove(body, { touches: at(120) })
    expect(below.className).toContain('peek')
    expect(below.style.transform).toMatch(/translateX\(-\d/)
    expect(document.querySelectorAll('.app > .screen')).toHaveLength(2) // no second copy of it
    // dimmed by the scrim's opacity alone, no per-frame filter on the page
    const scrim = document.querySelector<HTMLElement>('.backscrim')!
    expect(Number(scrim.style.opacity)).toBeGreaterThan(0)
    expect(below.style.filter).toBe('')
    fireEvent.touchCancel(body, { touches: [], changedTouches: at(120) })
    await pause()
    expect(below.className).not.toContain('peek')
    expect(below.style.transform).toBe('')
    expect(scrim.style.opacity).toBe('')
  })

  it('a swipe that starts on a swipeable row does not go back', async () => {
    reduceMotion()
    setup()
    toCats()
    swipe(inTop().getByTestId('row'), 60, 60 + window.innerWidth * 0.6)
    await pause()
    expect(nav.route).toEqual({ tab: 'more', screen: 'cats' })
  })

  it('a field or a switch blocks it too, but not from the left edge (28 px)', async () => {
    reduceMotion()
    setup()
    act(() => nav.switchTab('more'))
    act(() => nav.push({ tab: 'more', screen: 'limits' }))
    const W = window.innerWidth
    swipe(inTop().getByLabelText('Поле'), 60, 60 + W * 0.6)
    swipe(inTop().getByRole('switch', { name: 'Тумблер' }), 60, 60 + W * 0.6)
    await pause()
    expect(nav.route.screen).toBe('limits')

    swipe(inTop().getByRole('switch', { name: 'Тумблер' }), 10, 10 + W * 0.6)
    await waitFor(() => expect(nav.route.screen).toBe('root'))
  })

  it('a vertical move does not start it', async () => {
    reduceMotion()
    setup()
    toCats()
    const body = inTop().getByTestId('body')
    fireEvent.touchStart(body, { touches: at(60, 300) })
    fireEvent.touchMove(body, { touches: at(70, 340) })
    fireEvent.touchMove(body, { touches: at(60 + window.innerWidth * 0.6, 360) })
    fireEvent.touchEnd(body, { touches: [], changedTouches: at(60 + window.innerWidth * 0.6, 360) })
    await pause()
    expect(nav.route.screen).toBe('cats')
    expect(top().style.transform).toBe('')
  })

  it('an open menu blocks it', async () => {
    reduceMotion()
    setup()
    toCats()
    const menu = document.createElement('div')
    menu.setAttribute('role', 'menu')
    document.body.append(menu)
    try {
      swipe(inTop().getByTestId('body'), 60, 60 + window.innerWidth * 0.6)
      await pause()
      expect(nav.route.screen).toBe('cats')
    } finally {
      menu.remove()
    }
  })

  it('a menu open on a hidden lower screen does not block it', async () => {
    reduceMotion()
    setup()
    act(() => nav.switchTab('goals'))
    act(() => nav.push({ tab: 'goals', screen: 'archive' }))
    expect(document.querySelector('.screen.below [role="menu"]')).not.toBeNull()
    swipe(inTop().getByTestId('body'), 60, 60 + window.innerWidth * 0.6)
    await waitFor(() => expect(nav.route.screen).toBe('root'))
  })

  it('released while rubber-banded left of the edge, it eases back instead of jumping', () => {
    fakeFrames()
    setup()
    toCats()
    const el = top()
    const body = inTop().getByTestId('body')
    fireEvent.touchStart(body, { touches: at(100) })
    fireEvent.touchMove(body, { touches: at(120) })
    vi.advanceTimersByTime(200)
    fireEvent.touchMove(body, { touches: at(20) })
    const pulled = tx(el)
    expect(pulled).toBeLessThan(-20)
    vi.advanceTimersByTime(200)
    fireEvent.touchEnd(body, { touches: [], changedTouches: at(20) })
    vi.advanceTimersByTime(16)
    expect(tx(el)).toBeLessThan(0)
    expect(tx(el)).toBeGreaterThan(pulled)
    vi.advanceTimersByTime(2000)
    expect(el.style.transform).toBe('')
  })

  it('a short slow drag springs back and stays', async () => {
    reduceMotion()
    setup()
    toCats()
    const el = inTop().getByTestId('body')
    let now = performance.now()
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    fireEvent.touchStart(el, { touches: at(60) })
    now += 400
    fireEvent.touchMove(el, { touches: at(80) })
    now += 400
    fireEvent.touchMove(el, { touches: at(90) })
    now += 800
    fireEvent.touchEnd(el, { touches: [], changedTouches: at(90) })
    await pause()
    expect(nav.route.screen).toBe('cats')
  })

  it('a quick drag to 30 %, held still, then lifted is not a flick: it stays', async () => {
    reduceMotion()
    setup()
    toCats()
    const el = inTop().getByTestId('body')
    const W = window.innerWidth
    let now = performance.now()
    vi.spyOn(performance, 'now').mockImplementation(() => now)
    fireEvent.touchStart(el, { touches: at(60) })
    let x = 60
    for (let i = 1; i <= 6; i++) {
      now += 16
      x = 60 + 20 + (W * 0.3 * i) / 6
      fireEvent.touchMove(el, { touches: at(x) })
    }
    now += 300 // the finger rests, then lifts where it was (touchend reports it in changedTouches)
    fireEvent.touchEnd(el, { touches: [], changedTouches: at(x) })
    await pause()
    expect(nav.route.screen).toBe('cats')
  })

  it('touchcancel springs back even past the threshold', async () => {
    reduceMotion()
    setup()
    toCats()
    const el = inTop().getByTestId('body')
    fireEvent.touchStart(el, { touches: at(60) })
    fireEvent.touchMove(el, { touches: at(80) })
    fireEvent.touchMove(el, { touches: at(80 + window.innerWidth * 0.7) })
    fireEvent.touchCancel(el, { touches: [], changedTouches: at(80 + window.innerWidth * 0.7) })
    await pause()
    expect(nav.route.screen).toBe('cats')
    expect(top().style.transform).toBe('')
  })

  it('a drag cancels a push animation still running, so the page follows the finger', () => {
    reduceMotion()
    setup()
    toCats()
    const cancel = vi.fn()
    const el = top()
    el.getAnimations = () => [{ cancel } as unknown as Animation]
    const body = inTop().getByTestId('body')
    fireEvent.touchStart(body, { touches: at(60) })
    fireEvent.touchMove(body, { touches: at(80) })
    expect(cancel).toHaveBeenCalled()
  })

  it('the spring home never goes past the left edge, and can be caught mid-flight', () => {
    fakeFrames()
    setup()
    toCats()
    const el = top()
    const body = inTop().getByTestId('body')
    // drag out to 90 px slowly, then flick back to 40 px fast: the spring home starts with a strong leftward speed
    fireEvent.touchStart(body, { touches: at(100) })
    fireEvent.touchMove(body, { touches: at(120) })
    vi.advanceTimersByTime(100)
    fireEvent.touchMove(body, { touches: at(200) })
    vi.advanceTimersByTime(100)
    fireEvent.touchMove(body, { touches: at(210) })
    vi.advanceTimersByTime(16)
    fireEvent.touchMove(body, { touches: at(160) })
    fireEvent.touchEnd(body, { touches: [], changedTouches: at(160) })
    const seen: number[] = []
    for (let i = 0; i < 60; i++) {
      vi.advanceTimersByTime(16)
      seen.push(tx(el))
    }
    expect(Math.min(...seen)).toBeGreaterThanOrEqual(0)
    expect(seen.at(-1)).toBe(0)
    expect(nav.route.screen).toBe('cats')

    // a new drag: release slowly at ~40 px, then catch the spring and pull — the page follows from where it was
    fireEvent.touchStart(body, { touches: at(100) })
    fireEvent.touchMove(body, { touches: at(120) })
    vi.advanceTimersByTime(200)
    fireEvent.touchMove(body, { touches: at(160) })
    vi.advanceTimersByTime(200)
    fireEvent.touchEnd(body, { touches: [], changedTouches: at(160) })
    vi.advanceTimersByTime(48)
    const caught = tx(el)
    expect(caught).toBeGreaterThan(0)
    expect(caught).toBeLessThan(40)
    fireEvent.touchStart(body, { touches: at(200) })
    vi.advanceTimersByTime(200)
    expect(tx(el)).toBe(caught) // stopped where it was caught
    fireEvent.touchMove(body, { touches: at(250) })
    expect(tx(el)).toBeCloseTo(caught + 50, 5)
  })

  it('is off on a tab root and while the record sheet is open', async () => {
    reduceMotion()
    setup()
    const W = window.innerWidth
    swipe(inTop().getByTestId('body'), 60, 60 + W * 0.6)
    await pause()
    expect(nav.route).toEqual({ tab: 'home', screen: 'root' })

    toCats()
    document.documentElement.dataset.editing = '1'
    try {
      swipe(inTop().getByTestId('body'), 60, 60 + W * 0.6)
      await pause()
      expect(nav.route.screen).toBe('cats')
    } finally {
      delete document.documentElement.dataset.editing
    }
  })
})

describe('NavBar', () => {
  it('shows «‹ label», the 32 pt large title and a hidden compact title', () => {
    setup()
    act(() => nav.switchTab('more'))
    act(() => nav.push({ tab: 'more', screen: 'archive' }))
    expect(screen.getByRole('button', { name: 'Назад, Ещё' }).className).toContain('navback')
    const h1 = screen.getByRole('heading', { level: 1 })
    expect(h1.className).toContain('large')
    const small = top().querySelector('.navtitle')!
    expect(small.textContent).toBe('Архив')
    expect(small.getAttribute('aria-hidden')).toBe('true')
  })

  it('turns solid as soon as the large title touches the bar: a short page may stop with the title half under it', () => {
    setup()
    act(() => nav.switchTab('more'))
    act(() => nav.push({ tab: 'more', screen: 'archive' }))
    const bar = top().querySelector<HTMLElement>('.navbar')!
    const h1 = screen.getByRole('heading', { level: 1 })
    const at = (y: number, bottom: number) => () => ({ top: y, bottom }) as DOMRect
    bar.getBoundingClientRect = at(0, 105)
    h1.getBoundingClientRect = at(111, 146)
    fireEvent.scroll(window)
    expect(bar.className).not.toContain('solid')
    h1.getBoundingClientRect = at(87, 122)
    fireEvent.scroll(window)
    expect(bar.className).toContain('solid')
  })

  it('the bar keeps its height without buttons («Ещё») and the covered large title fades out', () => {
    const css = readFileSync('src/nav/nav.css', 'utf8')
    expect(css).toMatch(/\.navbar\.stick \{[^}]*min-height: calc\(44px \+ env\(safe-area-inset-top, 0px\)\)/)
    expect(css).toMatch(/\.navbar\.solid \+ h1\.large \{[^}]*opacity: 0/)
  })
})
