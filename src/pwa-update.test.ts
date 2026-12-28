import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createUpdateGate } from './pwa-update.ts'

const check = vi.fn()
const touch = () => document.dispatchEvent(new Event('pointerdown'))
let state: 'visible' | 'hidden'

function setVisibility(next: 'visible' | 'hidden') {
  state = next
  document.dispatchEvent(new Event('visibilitychange'))
}

beforeEach(() => {
  check.mockClear()
  state = 'visible'
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state })
})

describe('createUpdateGate', () => {
  it('does not apply while the app is in use', () => {
    const apply = vi.fn()
    const gate = createUpdateGate({ isEditing: () => false, apply, check, doc: document })
    touch()
    gate.onNeedRefresh()
    expect(apply).not.toHaveBeenCalled()
  })

  it('applies at once when nothing has been touched since the app was opened', () => {
    const apply = vi.fn()
    const gate = createUpdateGate({ isEditing: () => false, apply, check, doc: document })
    gate.onNeedRefresh()
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('back from the background it looks for a new version, and one that is waiting is applied', () => {
    const apply = vi.fn()
    let editing = true
    const gate = createUpdateGate({ isEditing: () => editing, apply, check, doc: document })
    touch()
    gate.onNeedRefresh()
    setVisibility('hidden')
    expect(check).not.toHaveBeenCalled()
    editing = false
    setVisibility('visible')
    expect(check).toHaveBeenCalled()
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('applies once the document becomes hidden', () => {
    const apply = vi.fn()
    const gate = createUpdateGate({ isEditing: () => false, apply, check, doc: document })
    touch()
    gate.onNeedRefresh()
    setVisibility('hidden')
    expect(apply).toHaveBeenCalledTimes(1)
    setVisibility('visible')
    setVisibility('hidden')
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('does not apply while a record form is open even if hidden, then applies on the next hidden after it closes', () => {
    const apply = vi.fn()
    let editing = true
    const gate = createUpdateGate({ isEditing: () => editing, apply, check, doc: document })
    touch()
    gate.onNeedRefresh()
    setVisibility('hidden')
    expect(apply).not.toHaveBeenCalled()
    setVisibility('visible')
    editing = false
    expect(apply).not.toHaveBeenCalled()
    setVisibility('hidden')
    expect(apply).toHaveBeenCalledTimes(1)
  })

  it('does nothing when no update is waiting', () => {
    const apply = vi.fn()
    createUpdateGate({ isEditing: () => false, apply, check, doc: document })
    setVisibility('hidden')
    expect(apply).not.toHaveBeenCalled()
  })
})
