// @vitest-environment jsdom

import { act, createElement } from 'react'
import { createPortal } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import SecondaryPageCard from '.'

const { push, isElectron, isNative } = vi.hoisted(() => ({
  push: vi.fn(),
  isElectron: vi.fn(),
  isNative: vi.fn()
}))

vi.mock('@/PageManager', () => ({ useSecondaryPage: () => ({ push }) }))
vi.mock('@/lib/platform', () => ({ isElectron, isNative }))

const path = '/notes/example'
const nestedPath = '/notes/embedded'
let container: HTMLDivElement
let portal: HTMLDivElement
let root: Root

function dispatchMouse(target: Element, type: string, init: MouseEventInit = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, ...init })
  act(() => {
    target.dispatchEvent(event)
  })
  return event
}

function renderCard(onNavigate = vi.fn(), onClick?: () => void) {
  act(() => {
    root.render(
      createElement(
        SecondaryPageCard,
        { to: path, onNavigate, onClick },
        createElement('p', null, 'Selectable note content'),
        createElement('a', { href: '/users/example' }, 'Profile'),
        createElement('button', null, 'Actions'),
        createElement(SecondaryPageCard, { to: nestedPath }, 'Quoted note'),
        createPortal(createElement('div', null, 'Overlay'), portal)
      )
    )
  })
  return { content: container.querySelector('p')!, onNavigate }
}

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  vi.resetAllMocks()
  vi.spyOn(window, 'open').mockReturnValue(null)
  container = document.createElement('div')
  portal = document.createElement('div')
  document.body.append(container, portal)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  window.getSelection()?.removeAllRanges()
  container.remove()
  portal.remove()
  vi.restoreAllMocks()
})

describe('secondary page cards', () => {
  it.each([
    ['click', { metaKey: true }],
    ['click', { ctrlKey: true }],
    ['auxclick', { button: 1 }]
  ] satisfies [string, MouseEventInit][])(
    'opens a new Web tab for %s with %o and runs the callback in the source tab',
    (type, init) => {
      const { content, onNavigate } = renderCard()
      const event = dispatchMouse(content, type, init)

      expect(event.defaultPrevented).toBe(true)
      expect(window.open).toHaveBeenCalledExactlyOnceWith(path, '_blank', 'noopener')
      expect(onNavigate).toHaveBeenCalledOnce()
      expect(push).not.toHaveBeenCalled()
    }
  )

  it('suppresses middle-button autoscroll only on the navigable card surface', () => {
    const { content } = renderCard()

    expect(dispatchMouse(content, 'mousedown', { button: 1 }).defaultPrevented).toBe(true)
    expect(dispatchMouse(content, 'mousedown').defaultPrevented).toBe(false)
    expect(
      dispatchMouse(container.querySelector('a')!, 'mousedown', { button: 1 }).defaultPrevented
    ).toBe(false)
    dispatchMouse(content, 'auxclick', { button: 2 })
    expect(window.open).not.toHaveBeenCalled()
  })

  it('lets nested cards, controls and portals receive their own gestures', () => {
    const { onNavigate } = renderCard()

    for (const target of [
      container.querySelector('a')!,
      container.querySelector('button')!,
      portal.firstElementChild!
    ]) {
      dispatchMouse(target, 'auxclick', { button: 1 })
    }
    expect(window.open).not.toHaveBeenCalled()
    dispatchMouse(
      container.querySelector('[data-clickable-card] [data-clickable-card]')!,
      'auxclick',
      { button: 1 }
    )
    expect(window.open).toHaveBeenCalledExactlyOnceWith(nestedPath, '_blank', 'noopener')
    expect(onNavigate).not.toHaveBeenCalled()
    expect(push).not.toHaveBeenCalled()
  })

  it('preserves text selection and then uses in-app navigation for a plain click', () => {
    const { content, onNavigate } = renderCard()
    const range = document.createRange()
    range.selectNodeContents(content)
    window.getSelection()!.addRange(range)
    dispatchMouse(content, 'click')
    expect(push).not.toHaveBeenCalled()
    expect(onNavigate).not.toHaveBeenCalled()

    window.getSelection()!.removeAllRanges()
    dispatchMouse(content, 'click')
    expect(push).toHaveBeenCalledExactlyOnceWith(path)
    expect(onNavigate).toHaveBeenCalledOnce()
    expect(window.open).not.toHaveBeenCalled()
  })

  it('uses a custom plain-click action while modified clicks still use the deep link', () => {
    const onClick = vi.fn()
    const { content } = renderCard(vi.fn(), onClick)

    dispatchMouse(content, 'click')
    dispatchMouse(content, 'auxclick', { button: 1 })
    expect(onClick).toHaveBeenCalledOnce()
    expect(push).not.toHaveBeenCalled()
    expect(window.open).toHaveBeenCalledExactlyOnceWith(path, '_blank', 'noopener')
  })

  it.each([
    ['Electron', isElectron],
    ['native mobile', isNative]
  ] as const)('keeps existing navigation in %s', (_, detectPlatform) => {
    detectPlatform.mockReturnValue(true)
    const { content, onNavigate } = renderCard()

    expect(dispatchMouse(content, 'mousedown', { button: 1 }).defaultPrevented).toBe(false)
    dispatchMouse(content, 'auxclick', { button: 1 })
    dispatchMouse(content, 'click', { ctrlKey: true })
    expect(window.open).not.toHaveBeenCalled()
    expect(push).toHaveBeenCalledExactlyOnceWith(path)
    expect(onNavigate).toHaveBeenCalledOnce()
  })
})
