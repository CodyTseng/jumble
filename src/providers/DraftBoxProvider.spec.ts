// @vitest-environment jsdom
import { showPublishToast } from '@/lib/publish-toast'
import postDraftService from '@/services/post-draft.service'
import { act, createElement, type MouseEvent } from 'react'
import { createRoot } from 'react-dom/client'
import { toast } from 'sonner'
import { expect, it, vi } from 'vitest'
import { DraftBoxProvider, useDraftBox } from './DraftBoxProvider'

const session = vi.hoisted(() => ({ pubkey: 'a'.repeat(64) }))
vi.mock('@/providers/NostrProvider', () => ({ useNostr: () => session }))
vi.mock('@/lib/publish-toast', () => ({ showPublishToast: vi.fn() }))
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('sonner', () => ({ toast: { info: vi.fn() } }))
vi.mock('@/services/post-draft.service', () => ({
  default: Object.assign(new EventTarget(), { get: vi.fn(), resumePending: vi.fn() })
}))

it('opens failed drafts only for the account that owns the persisted send record', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = createRoot(document.createElement('div'))
  let box!: ReturnType<typeof useDraftBox>
  function Probe() {
    box = useDraftBox()
    return null
  }

  const render = () => root.render(createElement(DraftBoxProvider, null, createElement(Probe)))
  const originalOwner = session.pubkey
  const author = 'b'.repeat(64)
  const draftId = 'post-from-another-account'
  const record = { id: draftId, pubkey: originalOwner, status: 'draft' as const }
  try {
    vi.mocked(postDraftService.get).mockReturnValue(
      record as ReturnType<typeof postDraftService.get>
    )
    await act(render)
    postDraftService.dispatchEvent(
      new CustomEvent('publish-start', { detail: { id: draftId, promise: Promise.resolve() } })
    )
    const open = vi.mocked(showPublishToast).mock.lastCall![0].openDrafts!
    vi.mocked(postDraftService.get).mockReturnValue({
      ...record,
      pubkey: author,
      status: 'failed'
    } as ReturnType<typeof postDraftService.get>)

    const event = { preventDefault: vi.fn() } as unknown as MouseEvent<HTMLButtonElement>
    await act(() => open(event))
    expect(box.open).toBe(false)
    expect(event.preventDefault).toHaveBeenCalledOnce()
    expect(toast.info).toHaveBeenCalledWith(
      'Switch account',
      expect.objectContaining({ description: expect.stringContaining('npub') })
    )

    session.pubkey = author
    await act(render)
    await act(() => open(event))
    expect(box.open).toBe(true)
    expect(box.activeTab).toBe('failed')
  } finally {
    await act(() => root.unmount())
    session.pubkey = originalOwner
    vi.unstubAllGlobals()
  }
})
