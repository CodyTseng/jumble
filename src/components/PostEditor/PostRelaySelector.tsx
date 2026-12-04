import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Modal, ModalContent } from '@/components/ui/modal'
import { Separator } from '@/components/ui/separator'
import { isProtectedEvent } from '@/lib/event'
import { simplifyUrl } from '@/lib/url'
import { cn } from '@/lib/utils'
import { useCurrentRelays } from '@/providers/CurrentRelaysProvider'
import { useFavoriteRelays } from '@/providers/FavoriteRelaysProvider'
import { useScreenSize } from '@/providers/ScreenSizeProvider'
import client from '@/services/client.service'
import { TPostTargetItem } from '@/types'
import { Check, ChevronDown, Radio } from 'lucide-react'
import { NostrEvent } from 'nostr-tools'
import { Dispatch, SetStateAction, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import RelayIcon from '../RelayIcon'

// The default target marker keeps added relays from implying protection in saved drafts.
const defaultTargets: TPostTargetItem[] = [{ type: 'optimalRelays' }]

export default function PostRelaySelector({
  isProtected,
  parentEvent,
  openFrom,
  onProtectedSuggestionChange,
  setAdditionalRelayUrls,
  initialItems,
  onItemsChange
}: {
  isProtected: boolean
  parentEvent?: NostrEvent
  openFrom?: string[]
  onProtectedSuggestionChange: (suggested: boolean) => void
  setAdditionalRelayUrls: Dispatch<SetStateAction<string[]>>
  initialItems?: TPostTargetItem[]
  onItemsChange?: (items: TPostTargetItem[]) => void
}) {
  const { t } = useTranslation()
  const { isSmallScreen } = useScreenSize()
  const [isDrawerOpen, setIsDrawerOpen] = useState(false)
  const { relayUrls } = useCurrentRelays()
  const { relaySets, favoriteRelays } = useFavoriteRelays()
  const [postTargetItems, setPostTargetItems] = useState<TPostTargetItem[]>(
    initialItems?.length ? initialItems : defaultTargets
  )
  const restoredFromDraft = useRef(!!initialItems?.length)
  const parentEventSeenOnRelays = useMemo(() => {
    if (!parentEvent || !isProtectedEvent(parentEvent)) {
      return []
    }
    return client.getSeenEventRelayUrls(parentEvent.id)
  }, [parentEvent])
  const selectedRelayUrls = useMemo(
    () =>
      Array.from(
        new Set(
          postTargetItems.flatMap((item) => {
            if (item.type === 'relay') return [item.url]
            if (item.type === 'relaySet') return item.urls
            return []
          })
        )
      ),
    [postTargetItems]
  )
  const selectableRelays = Array.from(
    new Set([
      ...parentEventSeenOnRelays,
      ...(openFrom ?? []),
      ...relayUrls,
      ...favoriteRelays,
      ...postTargetItems.flatMap((item) => (item.type === 'relay' ? [item.url] : []))
    ])
  )
  const selectableRelaySets = new Map(
    relaySets
      .filter(({ relayUrls }) => relayUrls.length)
      .map(({ id, name, relayUrls }) => [id, { name, urls: relayUrls }])
  )
  for (const item of postTargetItems) {
    if (item.type !== 'relaySet' || !item.urls.length) continue
    selectableRelaySets.set(item.id, {
      name: relaySets.find(({ id }) => id === item.id)?.name ?? '',
      urls: item.urls
    })
  }
  const relayCount = selectedRelayUrls.length
  let description: string
  if (!isProtected) {
    description = relayCount
      ? t('Optimal relays and {{count}} other relays', { count: relayCount })
      : t('Optimal relays')
  } else if (relayCount === 0) {
    description = t('No relays selected')
  } else {
    description =
      relayCount === 1
        ? simplifyUrl(selectedRelayUrls[0])
        : t('{{count}} relays', { count: relayCount })
  }

  useEffect(() => {
    // A restored draft already carries the user's chosen targets — don't clobber them.
    if (restoredFromDraft.current) {
      return
    }
    if (openFrom && openFrom.length) {
      setPostTargetItems(Array.from(new Set(openFrom)).map((url) => ({ type: 'relay', url })))
      return
    }
    if (parentEventSeenOnRelays && parentEventSeenOnRelays.length) {
      setPostTargetItems(parentEventSeenOnRelays.map((url) => ({ type: 'relay', url })))
      return
    }
    setPostTargetItems(defaultTargets)
  }, [openFrom, parentEventSeenOnRelays])

  useEffect(() => {
    const shouldProtect =
      selectedRelayUrls.length > 0 && !postTargetItems.some((item) => item.type === 'optimalRelays')
    onProtectedSuggestionChange(shouldProtect)
    setAdditionalRelayUrls(selectedRelayUrls)
    onItemsChange?.(postTargetItems)
  }, [postTargetItems, selectedRelayUrls])

  const handleRelayCheckedChange = useCallback((checked: boolean, url: string) => {
    if (checked) {
      setPostTargetItems((prev) => [...prev, { type: 'relay', url }])
    } else {
      setPostTargetItems((prev) =>
        withDefaultTarget(prev.filter((item) => !(item.type === 'relay' && item.url === url)))
      )
    }
  }, [])

  const handleRelaySetCheckedChange = useCallback(
    (checked: boolean, id: string, urls: string[]) => {
      if (checked) {
        setPostTargetItems((prev) => [...prev, { type: 'relaySet', id, urls }])
      } else {
        setPostTargetItems((prev) =>
          withDefaultTarget(prev.filter((item) => !(item.type === 'relaySet' && item.id === id)))
        )
      }
    },
    []
  )

  const summaryClass = cn(
    'h-9 min-w-0 max-w-full gap-1.5 px-2.5 text-sm font-normal',
    isProtected && !relayCount ? 'text-destructive' : 'text-foreground'
  )
  const summary = (
    <>
      <Radio className="size-4 shrink-0" />
      <span className="truncate">{description}</span>
    </>
  )

  if (!selectableRelaySets.size && !selectableRelays.length) {
    return (
      <span className={cn('inline-flex items-center', summaryClass)} title={t('Post to')}>
        {summary}
      </span>
    )
  }

  const content = (
    <>
      {Array.from(selectableRelaySets, ([id, { name, urls }]) => (
        <MenuItem
          key={id}
          checked={postTargetItems.some((item) => item.type === 'relaySet' && item.id === id)}
          onCheckedChange={(checked) => handleRelaySetCheckedChange(checked, id, urls)}
        >
          <div className="truncate">
            {name ? `${name} (${urls.length})` : t('{{count}} relays', { count: urls.length })}
          </div>
        </MenuItem>
      ))}
      {!!selectableRelaySets.size && selectableRelays.length > 0 && <MenuSeparator />}
      {selectableRelays.map((url) => (
        <MenuItem
          key={url}
          checked={postTargetItems.some((item) => item.type === 'relay' && item.url === url)}
          onCheckedChange={(checked) => handleRelayCheckedChange(checked, url)}
        >
          <div className="flex items-center gap-2">
            <RelayIcon url={url} />
            <div className="truncate">{simplifyUrl(url)}</div>
          </div>
        </MenuItem>
      ))}
    </>
  )
  const triggerLabel = (
    <>
      {summary}
      <ChevronDown className="size-3.5 shrink-0 opacity-60" />
    </>
  )

  if (isSmallScreen) {
    return (
      <>
        <Button
          variant="ghost"
          size="sm"
          title={t('Post to')}
          className={summaryClass}
          onClick={() => setIsDrawerOpen(true)}
        >
          {triggerLabel}
        </Button>
        <Modal open={isDrawerOpen} onOpenChange={setIsDrawerOpen}>
          <ModalContent title={t('Post to')} className="max-h-[80dvh]">
            <div className="overflow-y-auto overscroll-contain py-2">{content}</div>
          </ModalContent>
        </Modal>
      </>
    )
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" title={t('Post to')} className={summaryClass}>
          {triggerLabel}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[50vh] max-w-96" showScrollButtons>
        {content}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function withDefaultTarget(items: TPostTargetItem[]): TPostTargetItem[] {
  return items.length ? items : defaultTargets
}

function MenuSeparator() {
  const { isSmallScreen } = useScreenSize()
  if (isSmallScreen) {
    return <Separator />
  }
  return <DropdownMenuSeparator />
}

function MenuItem({
  children,
  checked,
  onCheckedChange
}: {
  children: React.ReactNode
  checked: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  const { isSmallScreen } = useScreenSize()

  if (isSmallScreen) {
    return (
      <div
        onClick={() => onCheckedChange(!checked)}
        className="clickable flex items-center gap-2 px-4 py-3"
      >
        <div className="flex size-4 shrink-0 items-center justify-center">
          {checked && <Check className="size-4" />}
        </div>
        {children}
      </div>
    )
  }

  return (
    <DropdownMenuCheckboxItem
      checked={checked}
      onSelect={(e) => e.preventDefault()}
      onCheckedChange={onCheckedChange}
      className="flex items-center gap-2"
    >
      {children}
    </DropdownMenuCheckboxItem>
  )
}
