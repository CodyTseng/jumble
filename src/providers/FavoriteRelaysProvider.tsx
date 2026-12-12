import { IS_COMMUNITY_MODE, COMMUNITY_RELAY_SETS } from '@/constants'
import {
  buildATag,
  createFavoriteRelaysDraftEvent,
  createRelaySetDraftEvent
} from '@/lib/draft-event'
import { formatError } from '@/lib/error'
import { compareEvents, getReplaceableEventIdentifier } from '@/lib/event'
import { getRelaySetFromEvent } from '@/lib/event-metadata'
import { randomString } from '@/lib/random'
import { getDefaultRelayUrls, mergeRelayUrls } from '@/lib/relay'
import { isWebsocketUrl, normalizeUrl } from '@/lib/url'
import client from '@/services/client.service'
import indexedDb from '@/services/indexed-db.service'
import relayObservations from '@/services/relay-observation.service'
import { TRelaySet } from '@/types'
import { Event, kinds } from 'nostr-tools'
import { createContext, useContext, useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { useNostr } from './NostrProvider'

type TFavoriteRelaysContext = {
  isLoadingFavorites: boolean
  isLoadingRelaySets: boolean
  favoriteRelays: string[]
  addFavoriteRelays: (relayUrls: string[]) => Promise<void>
  deleteFavoriteRelays: (relayUrls: string[]) => Promise<void>
  reorderFavoriteRelays: (reorderedRelays: string[]) => Promise<void>
  relaySets: TRelaySet[]
  createRelaySet: (relaySetName: string, relayUrls?: string[]) => Promise<void>
  addRelaySets: (newRelaySetEvents: Event[]) => Promise<void>
  deleteRelaySet: (id: string) => Promise<void>
  updateRelaySet: (newSet: TRelaySet) => Promise<void>
  reorderRelaySets: (reorderedSets: TRelaySet[]) => Promise<void>
}

const FavoriteRelaysContext = createContext<TFavoriteRelaysContext | undefined>(undefined)

export const useFavoriteRelays = () => {
  const context = useContext(FavoriteRelaysContext)
  if (!context) {
    throw new Error('useFavoriteRelays must be used within a FavoriteRelaysProvider')
  }
  return context
}

export function FavoriteRelaysProvider({ children }: { children: React.ReactNode }) {
  const {
    favoriteRelaysEvent,
    updateFavoriteRelaysEvent,
    pubkey,
    relayList,
    publish,
    isAccountDataReady
  } = useNostr()
  const activeEvent =
    !IS_COMMUNITY_MODE && favoriteRelaysEvent?.pubkey === pubkey ? favoriteRelaysEvent : null
  const [favoriteOrder, setFavoriteOrder] = useState<{ event: Event; urls: string[] }>()
  const [groups, setGroups] = useState<{ query: string; events: Event[]; ready: boolean }>()
  const relaySetTags = useMemo(
    () => activeEvent?.tags.filter(([name]) => name === 'a') ?? [],
    [activeEvent]
  )
  const prefix = `${kinds.Relaysets}:${pubkey}:`
  const relaySetIds = useMemo(
    () => [
      ...new Set(
        relaySetTags
          .filter(([, value]) => value?.startsWith(prefix))
          .map(([, value]) => value.slice(prefix.length))
          .filter(Boolean)
      )
    ],
    [relaySetTags, prefix]
  )
  const urls = useMemo(
    () => mergeRelayUrls(5, relayList?.write ?? [], getDefaultRelayUrls()),
    [relayList]
  )
  // Editing individual favorites does not change the group query.
  const query = useMemo(
    () => JSON.stringify([pubkey, relaySetIds, urls]),
    [pubkey, relaySetIds, urls]
  )
  const currentGroups = groups?.query === query ? groups : undefined
  const relaySets = useMemo(
    () =>
      IS_COMMUNITY_MODE
        ? COMMUNITY_RELAY_SETS
        : (currentGroups?.events.map(getRelaySetFromEvent) ?? []),
    [currentGroups?.events]
  )
  const isLoadingFavorites = !!pubkey && !isAccountDataReady
  const isLoadingRelaySets = isLoadingFavorites || (relaySetIds.length > 0 && !currentGroups?.ready)

  const favoriteRelays = useMemo(() => {
    if (favoriteOrder && favoriteOrder.event === activeEvent) return favoriteOrder.urls
    const relays = (activeEvent?.tags ?? [])
      .filter(([name, url]) => name === 'relay' && url)
      .map(([, url]) => normalizeUrl(url))
      .filter(Boolean)
    return [...new Set(relays)]
  }, [activeEvent, favoriteOrder])

  useEffect(() => {
    setGroups(undefined)
    if (!pubkey || !relaySetIds.length) return
    let cancelled = false
    const init = async () => {
      const cached = await Promise.all(
        relaySetIds.map((id) =>
          indexedDb.getReplaceableEvent(pubkey, kinds.Relaysets, id).catch(() => undefined)
        )
      )
      if (cancelled) return
      const stored = cached.filter((event): event is Event => !!event)
      setGroups({ query, events: stored, ready: false })
      const fetched = await client.fetchEvents(urls, {
        kinds: [kinds.Relaysets],
        authors: [pubkey],
        '#d': relaySetIds
      })
      if (cancelled) return
      const latest = new Map<string, Event>()
      for (const event of [...stored, ...fetched]) {
        const id = getReplaceableEventIdentifier(event)
        const previous = latest.get(id)
        if (!previous || compareEvents(event, previous) > 0) latest.set(id, event)
      }
      const events = relaySetIds
        .map((id) => latest.get(id))
        .filter((event): event is Event => !!event)
      setGroups({ query, events, ready: true })
      await Promise.all(events.map((event) => indexedDb.putReplaceableEvent(event)))
    }
    void init().catch((error) => {
      if (cancelled) return
      console.error('Failed to load relay sets:', error)
      setGroups((current) => ({ query, events: current?.events ?? [], ready: true }))
    })
    return () => {
      cancelled = true
    }
  }, [query])

  useEffect(() => {
    relayObservations.setProtectedUrls([
      ...getDefaultRelayUrls(),
      ...(relayList?.read ?? []),
      ...(relayList?.write ?? []),
      ...favoriteRelays,
      ...relaySets.flatMap((set) => set.relayUrls)
    ])
  }, [relayList, favoriteRelays, relaySets])

  const addFavoriteRelays = async (relayUrls: string[]) => {
    if (!pubkey || isLoadingFavorites) return
    const normalizedUrls = relayUrls
      .map((relayUrl) => normalizeUrl(relayUrl))
      .filter((url) => !!url && !favoriteRelays.includes(url))
    if (!normalizedUrls.length) return

    const draftEvent = createFavoriteRelaysDraftEvent(
      [...favoriteRelays, ...normalizedUrls],
      relaySetTags,
      activeEvent?.content ?? ''
    )
    try {
      const newFavoriteRelaysEvent = await publish(draftEvent)
      updateFavoriteRelaysEvent(newFavoriteRelaysEvent)
    } catch (error) {
      const errors = formatError(error)
      errors.forEach((err) => {
        toast.error(`Failed to add favorite relays: ${err}`, { duration: 10_000 })
      })
    }
  }

  const deleteFavoriteRelays = async (relayUrls: string[]) => {
    if (!pubkey || isLoadingFavorites) return
    const normalizedUrls = relayUrls
      .map((relayUrl) => normalizeUrl(relayUrl))
      .filter((url) => !!url && favoriteRelays.includes(url))
    if (!normalizedUrls.length) return

    const draftEvent = createFavoriteRelaysDraftEvent(
      favoriteRelays.filter((url) => !normalizedUrls.includes(url)),
      relaySetTags,
      activeEvent?.content ?? ''
    )
    try {
      const newFavoriteRelaysEvent = await publish(draftEvent)
      updateFavoriteRelaysEvent(newFavoriteRelaysEvent)
    } catch (error) {
      const errors = formatError(error)
      errors.forEach((err) => {
        toast.error(`Failed to delete favorite relays: ${err}`, { duration: 10_000 })
      })
    }
  }

  const createRelaySet = async (relaySetName: string, relayUrls: string[] = []) => {
    if (!pubkey || isLoadingRelaySets) return
    const normalizedUrls = relayUrls
      .map((url) => normalizeUrl(url))
      .filter((url) => isWebsocketUrl(url))
    const id = randomString()
    const relaySetDraftEvent = createRelaySetDraftEvent({
      id,
      name: relaySetName,
      relayUrls: normalizedUrls
    })
    try {
      const newRelaySetEvent = await publish(relaySetDraftEvent)
      await indexedDb.putReplaceableEvent(newRelaySetEvent)

      const favoriteRelaysDraftEvent = createFavoriteRelaysDraftEvent(
        favoriteRelays,
        [...relaySetTags, buildATag(newRelaySetEvent)],
        activeEvent?.content ?? ''
      )
      const newFavoriteRelaysEvent = await publish(favoriteRelaysDraftEvent)
      updateFavoriteRelaysEvent(newFavoriteRelaysEvent)
    } catch (error) {
      const errors = formatError(error)
      errors.forEach((err) => {
        toast.error(`Failed to create relay set: ${err}`, { duration: 10_000 })
      })
    }
  }

  const addRelaySets = async (newRelaySetEvents: Event[]) => {
    if (!pubkey || isLoadingRelaySets) return
    const favoriteRelaysDraftEvent = createFavoriteRelaysDraftEvent(
      favoriteRelays,
      [
        ...relaySetTags,
        ...newRelaySetEvents
          .map((event) => buildATag(event))
          .filter(([, value]) => !relaySetTags.some((tag) => tag[1] === value))
      ],
      activeEvent?.content ?? ''
    )
    try {
      const newFavoriteRelaysEvent = await publish(favoriteRelaysDraftEvent)
      updateFavoriteRelaysEvent(newFavoriteRelaysEvent)
    } catch (error) {
      const errors = formatError(error)
      errors.forEach((err) => {
        toast.error(`Failed to add relay sets: ${err}`, { duration: 10_000 })
      })
    }
  }

  const deleteRelaySet = async (id: string) => {
    if (!pubkey || isLoadingRelaySets) return
    const remaining = relaySetTags.filter(([, value]) => value !== prefix + id)
    if (remaining.length === relaySetTags.length) return

    const draftEvent = createFavoriteRelaysDraftEvent(
      favoriteRelays,
      remaining,
      activeEvent?.content ?? ''
    )
    try {
      const newFavoriteRelaysEvent = await publish(draftEvent)
      updateFavoriteRelaysEvent(newFavoriteRelaysEvent)
    } catch (error) {
      const errors = formatError(error)
      errors.forEach((err) => {
        toast.error(`Failed to delete relay set: ${err}`, { duration: 10_000 })
      })
    }
  }

  const updateRelaySet = async (newSet: TRelaySet) => {
    if (!pubkey || isLoadingRelaySets) return
    const oldRelaySetEvent = currentGroups?.events.find(
      (event) => getReplaceableEventIdentifier(event) === newSet.id
    )
    if (!oldRelaySetEvent) return
    const draftEvent = createRelaySetDraftEvent(newSet, oldRelaySetEvent.content)

    try {
      const newRelaySetEvent = await publish(draftEvent)
      await indexedDb.putReplaceableEvent(newRelaySetEvent)

      setGroups((current) => {
        if (!current || current.query !== query) return current
        const events = current.events.map((event) =>
          event === oldRelaySetEvent ? newRelaySetEvent : event
        )
        return { ...current, events }
      })
    } catch (error) {
      const errors = formatError(error)
      errors.forEach((err) => {
        toast.error(`Failed to update relay set: ${err}`, { duration: 10_000 })
      })
    }
  }

  const reorderFavoriteRelays = async (reorderedRelays: string[]) => {
    if (!pubkey || isLoadingFavorites) return
    if (activeEvent) setFavoriteOrder({ event: activeEvent, urls: reorderedRelays })
    const draftEvent = createFavoriteRelaysDraftEvent(
      reorderedRelays,
      relaySetTags,
      activeEvent?.content ?? ''
    )
    try {
      const newFavoriteRelaysEvent = await publish(draftEvent)
      updateFavoriteRelaysEvent(newFavoriteRelaysEvent)
    } catch (error) {
      const errors = formatError(error)
      errors.forEach((err) => {
        toast.error(`Failed to reorder favorite relays: ${err}`, { duration: 10_000 })
      })
    }
  }

  const reorderRelaySets = async (reorderedSets: TRelaySet[]) => {
    if (!pubkey || isLoadingRelaySets) return
    // Keep references that could not be resolved, including sets owned by other authors.
    const ordered = reorderedSets.map((set) => set.aTag)
    const visible = new Set(ordered.map((tag) => tag[1]))
    let index = 0
    const reorderedTags = relaySetTags.map((tag) =>
      visible.has(tag[1]) ? (ordered[index++] ?? tag) : tag
    )
    if (currentGroups) {
      const byId = new Map(
        currentGroups.events.map((event) => [getReplaceableEventIdentifier(event), event])
      )
      setGroups({ ...currentGroups, events: reorderedSets.map((set) => byId.get(set.id)!) })
    }
    const draftEvent = createFavoriteRelaysDraftEvent(
      favoriteRelays,
      reorderedTags,
      activeEvent?.content ?? ''
    )
    try {
      const newFavoriteRelaysEvent = await publish(draftEvent)
      updateFavoriteRelaysEvent(newFavoriteRelaysEvent)
    } catch (error) {
      const errors = formatError(error)
      errors.forEach((err) => {
        toast.error(`Failed to reorder relay sets: ${err}`, { duration: 10_000 })
      })
    }
  }

  return (
    <FavoriteRelaysContext.Provider
      value={{
        isLoadingFavorites,
        isLoadingRelaySets,
        favoriteRelays,
        addFavoriteRelays,
        deleteFavoriteRelays,
        reorderFavoriteRelays,
        relaySets,
        createRelaySet,
        addRelaySets,
        deleteRelaySet,
        updateRelaySet,
        reorderRelaySets
      }}
    >
      {children}
    </FavoriteRelaysContext.Provider>
  )
}
