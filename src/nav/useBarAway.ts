import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'

/** The finger's travel in one direction before the bar reacts: a tremble does nothing. */
const TRAVEL = 12

/**
 * The tab capsule leaves while the page is read downwards and comes back on a scroll up, a tap anywhere, the top of the
 * page or a new screen (as the iOS 26 tab bar). The mark is an attribute and not state: a scroll renders nothing.
 */
export function useBarAway(bar: RefObject<HTMLElement | null>, screenId: number, off: boolean): void {
  // where the current direction began
  const from = useRef(0)

  // runs after the navigator has put the new screen at its own scroll: that jump is not a scroll of the finger
  useLayoutEffect(() => {
    from.current = window.scrollY || 0
    bar.current?.removeAttribute('data-away')
  }, [bar, screenId])

  useEffect(() => {
    if (off) return
    let last = from.current
    const show = () => bar.current?.removeAttribute('data-away')
    const onScroll = () => {
      // an open sheet pins <body> (scrollLock.ts): the window reads 0 until it closes
      if (document.body.style.position === 'fixed') return
      const y = window.scrollY
      // turned around
      if ((y - last) * (last - from.current) < 0) from.current = last
      last = y
      if (y <= TRAVEL || y < from.current - TRAVEL) show()
      else if (y > from.current + TRAVEL) bar.current?.setAttribute('data-away', '')
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    // a scrolling finger ends in pointercancel, so this is a tap or a swipe
    const onTap = () => {
      from.current = last
      show()
    }
    window.addEventListener('pointerup', onTap)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('pointerup', onTap)
    }
  }, [bar, screenId, off])
}
