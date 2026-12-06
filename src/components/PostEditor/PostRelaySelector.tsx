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

export default function PostRelaySelector({
  parentEvent,
  openFrom,
  onProtectedSuggestionChange,
  setAdditionalRelayUrls,
  initialItems,
  onItemsChange
}: {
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
    initialItems && initialItems.length ? initialItems : []
  )
  const restoredFromDraft = useRef(!!(initialItems && initialItems.length))
  const parentEventSeenOnRelays = useMemo(() => {
    if (!parentEvent || !isProtectedEvent(parentEvent)) {
      return []
    }
    return client.getSeenEventRelayUrls(parentEvent.id)
  }, [parentEvent])
  const selectableRelays = useMemo(() => {
    return Array.from(
      new Set([
        ...parentEventSeenOnRelays,
        ...(openFrom ?? []),
        ...relayUrls,
        ...favoriteRelays,
        ...postTargetItems.flatMap((item) => (item.type === 'relay' ? [item.url] : []))
      ])
    )
  }, [parentEventSeenOnRelays, openFrom, relayUrls, favoriteRelays, postTargetItems])
  const description = useMemo(() => {
    if (postTargetItems.length === 0) {
      return t('No relays selected')
    }
    if (postTargetItems.length === 1) {
      const item = postTargetItems[0]
      if (item.type === 'optimalRelays') {
        return t('Optimal relays')
      }
      if (item.type === 'relay') {
        return simplifyUrl(item.url)
      }
      if (item.type === 'relaySet') {
        return item.urls.length > 1
          ? t('{{count}} relays', { count: item.urls.length })
          : simplifyUrl(item.urls[0])
      }
    }
    const hasOptimalRelays = postTargetItems.some((item) => item.type === 'optimalRelays')
    const relayCount = postTargetItems.reduce((count, item) => {
      if (item.type === 'relay') {
        return count + 1
      }
      if (item.type === 'relaySet') {
        return count + item.urls.length
      }
      return count
    }, 0)
    if (hasOptimalRelays) {
      return t('Optimal relays and {{count}} other relays', { count: relayCount })
    }
    return t('{{count}} relays', { count: relayCount })
  }, [postTargetItems])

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
    setPostTargetItems([{ type: 'optimalRelays' }])
  }, [openFrom, parentEventSeenOnRelays])

  useEffect(() => {
    const shouldProtect =
      postTargetItems.length > 0 && postTargetItems.every((item) => item.type !== 'optimalRelays')
    const relayUrls = postTargetItems.flatMap((item) => {
      if (item.type === 'relay') {
        return [item.url]
      }
      if (item.type === 'relaySet') {
        return item.urls
      }
      return []
    })

    onProtectedSuggestionChange(shouldProtect)
    setAdditionalRelayUrls(relayUrls)
    onItemsChange?.(postTargetItems)
  }, [postTargetItems])

  const handleOptimalRelaysCheckedChange = useCallback((checked: boolean) => {
    if (checked) {
      setPostTargetItems((prev) => [...prev, { type: 'optimalRelays' }])
    } else {
      setPostTargetItems((prev) => prev.filter((item) => item.type !== 'optimalRelays'))
    }
  }, [])

  const handleRelayCheckedChange = useCallback((checked: boolean, url: string) => {
    if (checked) {
      setPostTargetItems((prev) => [...prev, { type: 'relay', url }])
    } else {
      setPostTargetItems((prev) =>
        prev.filter((item) => !(item.type === 'relay' && item.url === url))
      )
    }
  }, [])

  const handleRelaySetCheckedChange = useCallback(
    (checked: boolean, id: string, urls: string[]) => {
      if (checked) {
        setPostTargetItems((prev) => [...prev, { type: 'relaySet', id, urls }])
      } else {
        setPostTargetItems((prev) =>
          prev.filter((item) => !(item.type === 'relaySet' && item.id === id))
        )
      }
    },
    []
  )

  const selectableRelaySets = useMemo(() => {
    const sets = new Map<string, { id: string; name: string; relayUrls: string[] }>(
      relaySets.filter(({ relayUrls }) => relayUrls.length > 0).map((set) => [set.id, set])
    )
    // A saved target must remain removable even if its relay set changed or was deleted.
    for (const item of postTargetItems) {
      if (item.type !== 'relaySet' || !item.urls.length || sets.has(item.id)) continue
      sets.set(item.id, {
        id: item.id,
        name: relaySets.find((set) => set.id === item.id)?.name ?? '',
        relayUrls: item.urls
      })
    }
    return Array.from(sets.values())
  }, [relaySets, postTargetItems])
  const optimalRelaysChecked = postTargetItems.some((item) => item.type === 'optimalRelays')
  const content = useMemo(() => {
    return (
      <>
        <MenuItem checked={optimalRelaysChecked} onCheckedChange={handleOptimalRelaysCheckedChange}>
          {t('Optimal relays')}
        </MenuItem>
        {selectableRelaySets.length > 0 && (
          <>
            <MenuSeparator />
            {selectableRelaySets.map(({ id, name, relayUrls }) => (
              <MenuItem
                key={id}
                checked={postTargetItems.some((item) => item.type === 'relaySet' && item.id === id)}
                onCheckedChange={(checked) => handleRelaySetCheckedChange(checked, id, relayUrls)}
              >
                <div className="truncate">
                  {name
                    ? `${name} (${relayUrls.length})`
                    : t('{{count}} relays', { count: relayUrls.length })}
                </div>
              </MenuItem>
            ))}
          </>
        )}
        {selectableRelays.length > 0 && (
          <>
            <MenuSeparator />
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
        )}
      </>
    )
  }, [postTargetItems, optimalRelaysChecked, selectableRelaySets, selectableRelays])

  const triggerClass = 'h-9 min-w-0 max-w-full gap-1.5 px-2.5 text-sm font-normal text-foreground'

  if (optimalRelaysChecked && !selectableRelaySets.length && !selectableRelays.length) {
    return (
      <span className={`inline-flex items-center ${triggerClass}`} title={t('Post to')}>
        <Radio className="size-4 shrink-0" />
        <span className="truncate">{description}</span>
      </span>
    )
  }

  if (isSmallScreen) {
    return (
      <>
        <Button
          variant="ghost"
          size="sm"
          title={t('Post to')}
          className={triggerClass}
          onClick={() => setIsDrawerOpen(true)}
        >
          <Radio className="size-4 shrink-0" />
          <span className="truncate">{description}</span>
          <ChevronDown className="size-3.5 shrink-0 opacity-60" />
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
        <Button variant="ghost" size="sm" title={t('Post to')} className={triggerClass}>
          <Radio className="size-4 shrink-0" />
          <span className="truncate">{description}</span>
          <ChevronDown className="size-3.5 shrink-0 opacity-60" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[50vh] max-w-96" showScrollButtons>
        {content}
      </DropdownMenuContent>
    </DropdownMenu>
  )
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
