import AccountDataLoading from '@/components/AccountDataLoading'
import { Button } from '@/components/ui/button'
import { normalizeUrl } from '@/lib/url'
import { useNostr } from '@/providers/NostrProvider'
import { TMailboxRelayScope } from '@/types'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragEndEvent
} from '@dnd-kit/core'
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy
} from '@dnd-kit/sortable'
import { restrictToVerticalAxis, restrictToParentElement } from '@dnd-kit/modifiers'
import MailboxRelay from './MailboxRelay'
import NewMailboxRelayInput from './NewMailboxRelayInput'
import RelayCountWarning from './RelayCountWarning'
import SaveButton from './SaveButton'

export default function MailboxSetting() {
  const { t } = useTranslation()
  const { account, pubkey, relayList, isRelayListReady, checkLogin } = useNostr()
  const [edits, setEdits] = useState(new Map<string, TMailboxRelayScope | null>())
  const [order, setOrder] = useState<string[]>()
  const hasChange = edits.size > 0 || !!order
  const clearDraft = () => {
    setEdits(new Map())
    setOrder(undefined)
  }
  useEffect(clearDraft, [account])

  // Apply only explicit edits to the latest mailbox, including late discovery results.
  const relays = useMemo(() => {
    const scopes = new Map(relayList?.originalRelays.map(({ url, scope }) => [url, scope]))
    edits.forEach((scope, url) => {
      if (scope) scopes.set(url, scope)
      else scopes.delete(url)
    })
    const urls = new Set([...(order ?? []), ...scopes.keys()])
    return [...urls].flatMap((url) => {
      const scope = scopes.get(url)
      return scope ? [{ url, scope }] : []
    })
  }, [relayList, edits, order])

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 8
      }
    }),
    useSensor(TouchSensor, {
      activationConstraint: {
        delay: 200,
        tolerance: 8
      }
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates
    })
  )

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event

    if (active.id !== over?.id) {
      const oldIndex = relays.findIndex((relay) => relay.url === active.id)
      const newIndex = relays.findIndex((relay) => relay.url === over?.id)

      if (oldIndex !== -1 && newIndex !== -1) {
        setOrder(arrayMove(relays, oldIndex, newIndex).map((relay) => relay.url))
      }
    }
  }

  if (!pubkey) {
    return (
      <div className="flex w-full flex-col items-center">
        <Button size="lg" onClick={() => checkLogin()}>
          {t('Login to set')}
        </Button>
      </div>
    )
  }

  if (!isRelayListReady || !relayList) {
    return <AccountDataLoading />
  }

  const changeMailboxRelayScope = (url: string, scope: TMailboxRelayScope) => {
    setEdits((prev) => new Map(prev).set(url, scope))
  }

  const removeMailboxRelay = (url: string) => {
    setEdits((prev) => new Map(prev).set(url, null))
  }

  const saveNewMailboxRelay = (url: string) => {
    if (url === '') return null
    const normalizedUrl = normalizeUrl(url)
    if (!normalizedUrl) {
      return t('Invalid relay URL')
    }
    if (relays.some((r) => r.url === normalizedUrl)) {
      return t('Relay already exists')
    }
    changeMailboxRelayScope(normalizedUrl, 'both')
    return null
  }

  return (
    <div className="space-y-4">
      <div className="text-muted-foreground space-y-1 text-xs">
        <div>{t('read relays description')}</div>
        <div>{t('write relays description')}</div>
        <div>{t('read & write relays notice')}</div>
      </div>
      <RelayCountWarning relays={relays} />
      <SaveButton mailboxRelays={relays} hasChange={hasChange} onSaved={clearDraft} />
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
        modifiers={[restrictToVerticalAxis, restrictToParentElement]}
      >
        <SortableContext items={relays.map((r) => r.url)} strategy={verticalListSortingStrategy}>
          <div className="space-y-2">
            {relays.map((relay) => (
              <MailboxRelay
                key={relay.url}
                mailboxRelay={relay}
                changeMailboxRelayScope={changeMailboxRelayScope}
                removeMailboxRelay={removeMailboxRelay}
              />
            ))}
          </div>
        </SortableContext>
      </DndContext>
      <NewMailboxRelayInput saveNewMailboxRelay={saveNewMailboxRelay} />
    </div>
  )
}
