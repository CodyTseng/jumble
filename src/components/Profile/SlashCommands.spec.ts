// @vitest-environment jsdom

import { toProfileSlashCommands } from '@/lib/link'
import { COMMAND_DEFINITION_KIND } from '@/lib/nip-cd'
import type { Event } from 'nostr-tools'
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import SlashCommands from './SlashCommands'

const { getCachedDefinitionEvents, refresh, subscribeCatalog, push } = vi.hoisted(() => ({
  getCachedDefinitionEvents: vi.fn<(executor: string) => Promise<Event[]>>(),
  refresh: vi.fn<(executor: string) => Promise<boolean>>(),
  subscribeCatalog: vi.fn<(executor: string, listener: (events: Event[]) => void) => () => void>(),
  push: vi.fn()
}))

vi.mock('@/services/nip-cd.service', () => ({
  default: { getCachedDefinitionEvents, refresh, subscribeCatalog }
}))
vi.mock('@/services/client.service', () => ({ default: {} }))
vi.mock('@/services/indexed-db.service', () => ({ default: {} }))
vi.mock('@/PageManager', () => ({ useSecondaryPage: () => ({ push }) }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))

const pubkey = 'a'.repeat(64)
function definition(name: string, id: string): Event {
  return {
    id: id.repeat(64),
    pubkey,
    sig: '2'.repeat(128),
    kind: COMMAND_DEFINITION_KIND,
    created_at: 1,
    content: '',
    tags: [
      ['d', name],
      ['command', name],
      ['title', name],
      ['description', 'Test command']
    ]
  }
}

let container: HTMLDivElement
let root: ReturnType<typeof createRoot>

beforeEach(() => {
  vi.resetAllMocks()
  subscribeCatalog.mockReturnValue(vi.fn())
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  container = document.createElement('div')
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  vi.unstubAllGlobals()
})

it('shows the refreshed count and opens the profile command list', async () => {
  let finishRefresh: () => void
  const request = new Promise<boolean>((resolve) => {
    finishRefresh = () => resolve(true)
  })
  const command = definition('test', '1')
  getCachedDefinitionEvents
    .mockResolvedValueOnce([command])
    .mockResolvedValueOnce([command, definition('next', '3')])
    .mockResolvedValue([])
  refresh.mockReturnValueOnce(request).mockResolvedValue(false)

  await act(async () => root.render(createElement(SlashCommands, { pubkey })))
  expect(refresh).toHaveBeenCalledWith(pubkey)
  expect(container.textContent).toBe('')

  await act(async () => finishRefresh())
  const button = container.querySelector('button')!
  expect(button.textContent).toBe('2Slash commands')
  act(() => button.click())
  expect(push).toHaveBeenCalledWith(toProfileSlashCommands(pubkey))

  await act(async () => root.render(createElement(SlashCommands, { pubkey: 'b'.repeat(64) })))
  expect(container.textContent).toBe('')
})

it('keeps the link hidden when the loaded catalog is empty', async () => {
  getCachedDefinitionEvents.mockResolvedValue([])
  refresh.mockResolvedValue(false)

  await act(async () => root.render(createElement(SlashCommands, { pubkey })))
  expect(getCachedDefinitionEvents).toHaveBeenCalledTimes(2)
  expect(container.textContent).toBe('')
})

it('updates the mounted profile when another view refreshes its command catalog', async () => {
  const command = definition('test', '1')
  const unsubscribe = vi.fn()
  getCachedDefinitionEvents.mockResolvedValue([command])
  refresh.mockResolvedValue(false)
  subscribeCatalog.mockReturnValue(unsubscribe)

  await act(async () => root.render(createElement(SlashCommands, { pubkey })))
  expect(container.textContent).toBe('1Slash commands')
  const [executor, notify] = subscribeCatalog.mock.calls[0]
  expect(executor).toBe(pubkey)

  act(() => notify([command, definition('next', '3')]))
  expect(container.textContent).toBe('2Slash commands')
  act(() => notify([]))
  expect(container.textContent).toBe('')

  await act(async () => root.render(createElement(SlashCommands, { pubkey: 'b'.repeat(64) })))
  expect(unsubscribe).toHaveBeenCalledOnce()
})
