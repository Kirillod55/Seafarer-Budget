// A new service-worker version is applied while the app is hidden or not touched yet since it was opened (a home-screen
// app on the iPhone is frozen as soon as it is hidden, so waiting for that alone kept the old version for days), and
// never while a record form is open — a reload would wipe what the user is typing.
export function createUpdateGate(opts: {
  isEditing(): boolean
  apply(): void
  /** Looks for a new version: a home-screen app comes back from the background without loading, so nobody else does. */
  check(): void
  doc: Document
}): { onNeedRefresh(): void } {
  const { isEditing, apply, check, doc } = opts
  let pending = false
  let touched = false

  const tryApply = () => {
    if (!pending || isEditing() || (touched && doc.visibilityState !== 'hidden')) return
    pending = false
    apply()
  }
  const touch = () => {
    touched = true
  }

  doc.addEventListener('pointerdown', touch, true)
  doc.addEventListener('keydown', touch, true)
  doc.addEventListener('visibilitychange', () => {
    if (doc.visibilityState === 'visible') {
      touched = false
      check()
    }
    tryApply()
  })

  return {
    onNeedRefresh() {
      pending = true
      tryApply()
    },
  }
}
