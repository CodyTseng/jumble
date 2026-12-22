import { ExtendedKind } from '@/constants'
import { BoundedMap } from '@/lib/bounded-map'
import { ElectronPool } from '@/lib/electron-pool'
import {
  compareEvents,
  getReplaceableCoordinate,
  getReplaceableCoordinateFromEvent,
  isReplaceableEvent
} from '@/lib/event'
import { getProfileFromEvent, getRelayListFromEvent } from '@/lib/event-metadata'
import { isElectron } from '@/lib/platform'
import { formatPubkey, isValidPubkey, pubkeyToNpub, userIdToPubkey } from '@/lib/pubkey'
import { filterOutBigRelays, getDefaultRelayUrls, getSearchRelayUrls } from '@/lib/relay'
import { SmartPool } from '@/lib/smart-pool'
import { getPubkeysFromPTags, getServersFromServerTags, tagNameEquals } from '@/lib/tag'
import { keepPageBoundary, mergeTimelines } from '@/lib/timeline'
import { subscribeRelays } from '@/lib/relay-subscription'
import { isLocalNetworkUrl, isWebsocketUrl, normalizeUrl } from '@/lib/url'
import { isSafari } from '@/lib/utils'
import { ISigner, TProfile, TPublishOptions, TRelayList, TSubRequestFilter } from '@/types'
import { IRelay, IRelayPool } from '@/types/relay-pool'
import { sha256 } from '@noble/hashes/sha2.js'
import DataLoader from 'dataloader'
import dayjs from 'dayjs'
import FlexSearch from 'flexsearch'
import { LRUCache } from 'lru-cache'
import {
  EventTemplate,
  Filter,
  kinds,
  matchFilters,
  Event as NEvent,
  nip19,
  VerifiedEvent
} from 'nostr-tools'
import indexedDb from './indexed-db.service'
import storage from './local-storage.service'
import relayObservations from './relay-observation.service'
import { publishRelayEvent } from '@/lib/relay-publication'

type TTimelineRef = [string, number]

// Upper bound on how many relay acceptances are required to treat a publish as
// successful. With many target relays, demanding a full third can leave the
// publish "failing" (and dumping a wall of relay errors into a toast) even
// though the event already landed on plenty of relays. Once this many relays
// accept, the event is discoverable, so we stop waiting for the 1/3 quota.
const MAX_PUBLISH_SUCCESS_THRESHOLD = 4
const EVENT_CACHE_MAX_SIZE = 10_000
const REPLACEABLE_EVENT_CACHE_MAX_SIZE = 5_000
const PROFILE_CACHE_MAX_SIZE = 5_000
const SEEN_ON_CACHE_MAX_SIZE = 10_000
const TIMELINE_CACHE_MAX_SIZE = 200
const TIMELINE_MAX_REFS = 2_000

class ClientService extends EventTarget {
  static instance: ClientService

  signer?: ISigner
  pubkey?: string
  onRelayList?: (event: NEvent) => void
  private pool: IRelayPool
  private externalSeenOn = new BoundedMap<string, Set<string>>({
    maxSize: SEEN_ON_CACHE_MAX_SIZE
  })

  // Configured local relays and explicitly browsed feeds bypass connection policy.
  // Other public ws:// relays remain subject to Allow insecure connections.
  private browsingRelays: string[] = []
  private ownRelays: string[] = []
  private ownRelayUrls = new Set<string>()
  private trustedInsecureRelaysKey = ''
  private signerRelayRefs = new Map<string, number>()

  setCurrentRelays(urls: string[]) {
    this.browsingRelays = urls
    this.refreshTrustedInsecureRelays()
  }

  // Only the current account’s explicitly configured read/write relays belong here.
  setOwnRelayUrls(urls: string[]) {
    this.ownRelays = urls
    this.ownRelayUrls = new Set(urls.map(normalizeUrl).filter(Boolean))
    this.refreshTrustedInsecureRelays()
  }

  acquireSignerRelayUrls(urls: string[]) {
    const localUrls = Array.from(new Set(urls.map(normalizeUrl))).filter(
      (url) => isWebsocketUrl(url) && isLocalNetworkUrl(url)
    )
    for (const url of localUrls) {
      this.signerRelayRefs.set(url, (this.signerRelayRefs.get(url) ?? 0) + 1)
    }
    this.refreshTrustedInsecureRelays()
    let released = false
    return () => {
      if (released) return
      released = true
      for (const url of localUrls) {
        const count = (this.signerRelayRefs.get(url) ?? 0) - 1
        if (count > 0) this.signerRelayRefs.set(url, count)
        else this.signerRelayRefs.delete(url)
      }
      this.refreshTrustedInsecureRelays()
    }
  }

  private isAllowedUserRelay(url: string, pubkey: string) {
    return (
      pubkey === this.pubkey || !isLocalNetworkUrl(url) || this.ownRelayUrls.has(normalizeUrl(url))
    )
  }

  // SmartPool normalizes these URLs, so we collect them raw here.
  private refreshTrustedInsecureRelays() {
    const trusted = new Set<string>()
    const urls = this.ownRelays
      .filter(isLocalNetworkUrl)
      .concat(this.browsingRelays, Array.from(this.signerRelayRefs.keys()))
    for (const url of urls) {
      if (isWebsocketUrl(url)) {
        trusted.add(url)
      }
    }
    const sorted = Array.from(trusted).sort()
    const key = sorted.join(',')
    if (key === this.trustedInsecureRelaysKey) return
    this.trustedInsecureRelaysKey = key
    this.pool.setTrustedInsecureRelayUrls(sorted)
  }

  private timelines = new BoundedMap<
    string,
    | {
        refs: TTimelineRef[]
        filter: TSubRequestFilter
        urls: string[]
      }
    | string[]
    | undefined
  >({ maxSize: TIMELINE_CACHE_MAX_SIZE })
  private replaceableEventCacheMap = new BoundedMap<string, NEvent>({
    maxSize: REPLACEABLE_EVENT_CACHE_MAX_SIZE
  })
  private eventCacheMap = new BoundedMap<string, Promise<NEvent | undefined>>({
    maxSize: EVENT_CACHE_MAX_SIZE
  })
  private groupMetadataCache = new LRUCache<string, Promise<NEvent | undefined>>({
    max: 200,
    ttl: 60_000
  })
  private eventDataLoader = new DataLoader<string, NEvent | undefined>(
    (ids) => Promise.all(ids.map((id) => this._fetchEvent(id))),
    { cacheMap: this.eventCacheMap }
  )
  private fetchEventFromBigRelaysDataloader = new DataLoader<string, NEvent | undefined>(
    this.fetchEventsFromBigRelays.bind(this),
    { cache: false, batchScheduleFn: (callback) => setTimeout(callback, 50) }
  )

  private userIndex = new FlexSearch.Index({
    tokenize: 'forward'
  })

  constructor() {
    super()
    if (isElectron()) {
      this.pool = new ElectronPool(() =>
        this.signer ? (evt) => this.signer!.signEvent(evt) : undefined
      )
    } else {
      this.pool = new SmartPool({ observe: relayObservations.record })
    }
    this.pool.setAllowInsecure(storage.getAllowInsecureConnection())
    this.pool.trackRelays = true
  }

  public static getInstance(): ClientService {
    if (!ClientService.instance) {
      ClientService.instance = new ClientService()
      ClientService.instance.init()
    }
    return ClientService.instance
  }

  async init() {
    await indexedDb.iterateProfileEvents((profileEvent) => this.addUsernameToIndex(profileEvent))
  }

  get relayPool(): IRelayPool {
    return this.pool
  }

  setAllowInsecure(allow: boolean) {
    this.pool.setAllowInsecure(allow)
  }

  async determineTargetRelays(
    event: NEvent,
    { specifiedRelayUrls, additionalRelayUrls, skipAuthorRelayLookup }: TPublishOptions = {}
  ) {
    if (event.kind === kinds.Report) {
      const targetEventId = event.tags.find(tagNameEquals('e'))?.[1]
      if (targetEventId) {
        return this.getSeenEventRelayUrls(targetEventId)
      }
    }

    const defaultRelays = getDefaultRelayUrls()
    const relaySet = new Set<string>()
    if (specifiedRelayUrls?.length) {
      specifiedRelayUrls.forEach((url) => relaySet.add(url))
    } else {
      additionalRelayUrls?.forEach((url) => relaySet.add(url))
      if (
        !specifiedRelayUrls?.length &&
        ![kinds.Contacts, kinds.Mutelist, ExtendedKind.PINNED_USERS].includes(event.kind)
      ) {
        const mentions: string[] = []
        const addMention = (pubkey?: string) => {
          if (pubkey && isValidPubkey(pubkey) && !mentions.includes(pubkey)) {
            mentions.push(pubkey)
          }
        }
        event.tags.forEach((tag) => {
          const [tagName, tagValue] = tag
          if (['p', 'P'].includes(tagName)) {
            addMention(tagValue)
          } else if (tagName === 'e' && tag[3] === 'root') {
            // The thread root author may not be p-tagged (e.g. replying in one's
            // own thread), but their read relays must still receive the reply
            // since thread queries go through them
            addMention(tag[4])
          } else if (tagName === 'a' && tag[3] === 'root') {
            addMention(tagValue?.split(':')[1])
          }
        })
        if (mentions.length > 0) {
          const relayLists = await this.fetchRelayLists(mentions)
          relayLists.forEach((relayList) => {
            relayList.read.slice(0, 5).forEach((url) => relaySet.add(url))
          })
        }
      }

      if (!skipAuthorRelayLookup) {
        const relayList = await this.fetchRelayList(event.pubkey)
        relayList.write.forEach((url) => relaySet.add(url))
      }

      if (
        [
          kinds.RelayList,
          kinds.Contacts,
          ExtendedKind.FAVORITE_RELAYS,
          ExtendedKind.NIP_CD_INSTALLED_COMMANDS,
          ExtendedKind.BLOSSOM_SERVER_LIST,
          ExtendedKind.RELAY_REVIEW,
          ExtendedKind.DM_RELAYS
        ].includes(event.kind)
      ) {
        defaultRelays.forEach((url) => relaySet.add(url))
      }

      if (event.kind === ExtendedKind.COMMENT) {
        const rootITag = event.tags.find(tagNameEquals('I'))
        if (rootITag) {
          // For external content comments, always publish to default relays
          defaultRelays.forEach((url) => relaySet.add(url))
        }
      }
    }

    if (!relaySet.size) {
      defaultRelays.forEach((url) => relaySet.add(url))
    }

    return Array.from(relaySet)
  }

  async determineRelaysByFilter(filter: Filter) {
    if (filter.search) {
      return getSearchRelayUrls()
    } else if (filter.authors?.length) {
      const relayLists = await this.fetchRelayLists(filter.authors)
      return Array.from(new Set(relayLists.flatMap((list) => list.write.slice(0, 5))))
    } else if (filter['#p']?.length) {
      const relayLists = await this.fetchRelayLists(filter['#p'])
      return Array.from(new Set(relayLists.flatMap((list) => list.read.slice(0, 5))))
    }
    return getDefaultRelayUrls()
  }

  async publishEvent(relayUrls: string[], event: NEvent) {
    const uniqueRelayUrls = Array.from(new Set(relayUrls))
    await new Promise<void>((resolve, reject) => {
      let successCount = 0
      let finishedCount = 0
      let resolved = false
      // Consider the publish a success once a third of the relays accept the
      // event, but cap the requirement so a large relay set doesn't demand many
      // acceptances — a handful of accepting relays is enough to propagate it.
      const successThreshold = Math.min(uniqueRelayUrls.length / 3, MAX_PUBLISH_SUCCESS_THRESHOLD)
      const errors: { url: string; error: any }[] = []

      const checkCompletion = (url: string, success: boolean, error?: unknown) => {
        if (error) {
          errors.push({ url, error })
        }
        if (success) {
          successCount++
        }
        finishedCount++

        if (!resolved && successCount >= successThreshold) {
          resolved = true
          this.emitNewEvent(event, uniqueRelayUrls)
          if (
            event.kind === ExtendedKind.DM_RELAYS ||
            event.kind === ExtendedKind.ENCRYPTION_KEY_ANNOUNCEMENT
          ) {
            this.updateReplaceableEventCache(event)
          }
          resolve()
        }
        if (finishedCount >= uniqueRelayUrls.length) {
          reject(
            new AggregateError(
              errors.map(
                ({ url, error }) =>
                  new Error(`${url}: ${error instanceof Error ? error.message : String(error)}`)
              )
            )
          )
        }
      }

      Promise.allSettled(
        uniqueRelayUrls.map(async (url) => {
          // eslint-disable-next-line @typescript-eslint/no-this-alias
          const that = this
          const relay = await this.pool.ensureRelay(url).catch(() => {
            return undefined
          })
          if (!relay) {
            checkCompletion(url, false, new Error('Cannot connect to relay'))
            return
          }

          relay.publishTimeout = 10_000 // 10s
          // AUTH identifies the logged-in session, even when a temporary key
          // authored the event being published.
          try {
            await publishRelayEvent(
              relay,
              event,
              relayObservations.record,
              that.signer
                ? () =>
                    relay
                      .auth((authEvt: EventTemplate) => that.signer!.signEvent(authEvt))
                      .then(() => undefined)
                : undefined
            )
            that.trackEventSeenOn(event.id, relay)
            checkCompletion(url, true)
          } catch (error) {
            checkCompletion(url, false, error)
          }
        })
      )
    })
  }

  emitNewEvent(event: NEvent, relays: string[] = []) {
    this.addEventToCache(event)
    this.dispatchEvent(new CustomEvent('newEvent', { detail: { event, relays } }))
  }

  async signHttpAuth(url: string, method: string, description = '') {
    if (!this.signer) {
      throw new Error('Please login first to sign the event')
    }
    const event = await this.signer?.signEvent({
      content: description,
      kind: kinds.HTTPAuth,
      created_at: dayjs().unix(),
      tags: [
        ['u', url],
        ['method', method]
      ]
    })
    return 'Nostr ' + btoa(JSON.stringify(event))
  }

  /** =========== Timeline =========== */

  private generateTimelineKey(urls: string[], filter: Filter) {
    const stableFilter: any = {}
    Object.entries(filter)
      .sort()
      .forEach(([key, value]) => {
        if (key === 'limit') return
        if (Array.isArray(value)) {
          stableFilter[key] = [...value].sort()
        }
        stableFilter[key] = value
      })
    const paramsStr = JSON.stringify({
      urls: [...urls].sort(),
      filter: stableFilter
    })
    const encoder = new TextEncoder()
    const data = encoder.encode(paramsStr)
    const hashBuffer = sha256(data)
    const hashArray = Array.from(new Uint8Array(hashBuffer))
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('')
  }

  private generateMultipleTimelinesKey(subRequests: { urls: string[]; filter: Filter }[]) {
    const keys = subRequests.map(({ urls, filter }) => this.generateTimelineKey(urls, filter))
    const encoder = new TextEncoder()
    const data = encoder.encode(JSON.stringify(keys.sort()))
    const hashBuffer = sha256(data)
    const hashArray = Array.from(new Uint8Array(hashBuffer))
    return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('')
  }

  async getEventsFromIndexed(filter: Filter | Filter[], limit?: number) {
    const items = await indexedDb.getEvents(filter, limit)
    const storedEvents: NEvent[] = []
    items.forEach((item) => {
      storedEvents.push(item.event)
      this.trackEventExternalSeenOn(item.event.id, item.relays)
      this.addEventToCache(item.event)
    })
    return storedEvents
  }

  async subscribeTimeline(
    subRequests: { urls: string[]; filter: TSubRequestFilter }[],
    {
      onEvents,
      onNew,
      onClose
    }: {
      onEvents: (events: NEvent[], eosed: boolean) => void
      onNew: (evt: NEvent) => void
      onClose?: (url: string, reason: string) => void
    },
    {
      startLogin,
      needSort = true,
      needSaveToDb = false
    }: {
      startLogin?: () => void
      needSort?: boolean
      needSaveToDb?: boolean
    } = {}
  ) {
    const newEventIdSet = new Set<string>()
    const requestCount = subRequests.length
    const threshold = Math.floor(requestCount / 2)
    const timelines: NEvent[][] = new Array(requestCount).fill(0).map(() => [])
    let eosedCount = 0

    const subs = await Promise.all(
      subRequests.map(({ urls, filter }, i) => {
        return this._subscribeTimeline(
          urls,
          filter,
          {
            onEvents: (_events, _eosed) => {
              if (_eosed) {
                eosedCount++
              }

              timelines[i] = _events
              if (eosedCount >= threshold) {
                const events = needSort
                  ? keepPageBoundary(mergeTimelines(timelines), filter.limit)
                  : mergeTimelines(timelines, filter.limit)
                onEvents(events, eosedCount >= requestCount)
              }
            },
            onNew: (evt) => {
              if (newEventIdSet.has(evt.id)) return
              newEventIdSet.add(evt.id)
              onNew(evt)
            },
            onClose
          },
          { startLogin, needSort, needSaveToDb }
        )
      })
    )

    const key = this.generateMultipleTimelinesKey(subRequests)
    this.timelines.set(
      key,
      subs.map((sub) => sub.timelineKey)
    )

    return {
      closer: () => {
        onEvents = () => {}
        onNew = () => {}
        subs.forEach((sub) => {
          sub.closer()
        })
      },
      timelineKey: key
    }
  }

  async loadMoreTimeline(key: string, until: number, limit: number) {
    const timeline = this.timelines.get(key)
    if (!timeline) return []

    if (!Array.isArray(timeline)) {
      return this._loadMoreTimeline(key, until, limit)
    }
    const timelines = await Promise.all(
      timeline.map((key) => this._loadMoreTimeline(key, until, limit))
    )

    const eventIdSet = new Set<string>()
    const events: NEvent[] = []
    timelines.forEach((timeline) => {
      timeline.forEach((evt) => {
        if (eventIdSet.has(evt.id)) return
        eventIdSet.add(evt.id)
        events.push(evt)
      })
    })
    events.sort((a, b) => compareEvents(b, a))
    return keepPageBoundary(events, limit)
  }

  subscribe(
    urls: string[],
    filter: Filter | Filter[],
    {
      onevent,
      oneose,
      onReadComplete,
      onclose,
      startLogin,
      onAllClose
    }: {
      onevent?: (evt: NEvent) => void
      oneose?: (eosed: boolean) => void
      onReadComplete?: (url: string) => void
      onclose?: (url: string, reason: string) => void
      startLogin?: () => void
      onAllClose?: (reasons: string[]) => void
    }
  ) {
    const relays = Array.from(new Set(urls))
    const filters = Array.isArray(filter) ? filter : [filter]

    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const that = this
    const _knownIds = new Set<string>()
    const networkSub = subscribeRelays(this.pool, relays, filters, {
      observe: relayObservations.record,
      receivedEvent: (relay, id) => {
        that.trackEventSeenOn(id, relay)
      },
      alreadyHaveEvent: (id: string) => {
        const have = _knownIds.has(id)
        if (have) return true
        _knownIds.add(id)
        return false
      },
      onevent,
      oneose,
      onReadComplete,
      onclose,
      onAllClose,
      startLogin,
      getAuthenticator: () => {
        if (!that.signer) return undefined
        return async (relay) => {
          await relay.auth(async (authEvt: EventTemplate) => {
            const evt = await that.signer!.signEvent(authEvt)
            if (!evt) throw new Error('sign event failed')
            return evt as VerifiedEvent
          })
        }
      }
    })

    const handleNewEventFromInternal = (data: Event) => {
      const customEvent = data as CustomEvent<{ event: NEvent; relays: string[] }>
      const { event: evt, relays: _relays } = customEvent.detail
      if (!_relays.some((url) => relays.includes(url))) {
        return
      }
      const _filters = filters.filter((f) => !f.search)
      if (_filters.length === 0 || !matchFilters(_filters, evt)) return

      const id = evt.id
      const have = _knownIds.has(id)
      if (have) return

      _knownIds.add(id)
      onevent?.(evt)
    }

    this.addEventListener('newEvent', handleNewEventFromInternal)

    return {
      close: () => {
        this.removeEventListener('newEvent', handleNewEventFromInternal)
        networkSub.close()
      }
    }
  }

  private async _subscribeTimeline(
    urls: string[],
    filter: TSubRequestFilter, // filter with limit,
    {
      onEvents,
      onNew,
      onClose
    }: {
      onEvents: (events: NEvent[], eosed: boolean) => void
      onNew: (evt: NEvent) => void
      onClose?: (url: string, reason: string) => void
    },
    {
      startLogin,
      needSort = true,
      needSaveToDb = false
    }: {
      startLogin?: () => void
      needSort?: boolean
      needSaveToDb?: boolean
    } = {}
  ) {
    const relays = Array.from(new Set(urls))
    const key = this.generateTimelineKey(relays, filter)
    const timeline = this.timelines.get(key)
    let cachedEvents: NEvent[] = []
    let since: number | undefined
    if (timeline && !Array.isArray(timeline) && timeline.refs.length && needSort) {
      cachedEvents = (await this.eventDataLoader.loadMany(timeline.refs.map(([id]) => id))).filter(
        (evt) => !!evt && !(evt instanceof Error)
      ) as NEvent[]
      if (cachedEvents.length) {
        onEvents([...cachedEvents], false)
        since = cachedEvents[0].created_at + 1
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const that = this
    let events: NEvent[] = []
    let eosedAt: number | null = null
    const subCloser = this.subscribe(relays, since ? { ...filter, since } : filter, {
      startLogin,
      onevent: (evt: NEvent) => {
        that.addEventToCache(evt)
        // not eosed yet, push to events
        if (!eosedAt) {
          return events.push(evt)
        }
        // new event
        if (evt.created_at > eosedAt) {
          onNew(evt)
          if (needSaveToDb) {
            indexedDb.putEvents([{ event: evt, relays: that.getEventHints(evt.id) }])
          }
        }

        const timeline = that.timelines.get(key)
        if (!timeline || Array.isArray(timeline) || !timeline.refs.length) {
          return
        }

        // find the right position to insert
        let idx = 0
        for (const ref of timeline.refs) {
          if (evt.created_at > ref[1] || (evt.created_at === ref[1] && evt.id < ref[0])) {
            break
          }
          // the event is already in the cache
          if (evt.created_at === ref[1] && evt.id === ref[0]) {
            return
          }
          idx++
        }
        // the event is too old, ignore it
        if (idx >= timeline.refs.length) return

        // insert the event to the right position
        timeline.refs.splice(idx, 0, [evt.id, evt.created_at])
        if (timeline.refs.length > TIMELINE_MAX_REFS) {
          timeline.refs.length = TIMELINE_MAX_REFS
        }
      },
      oneose: (eosed) => {
        if (eosed && !eosedAt) {
          eosedAt = dayjs().unix()
        }
        // (algo feeds) no need to sort and cache
        if (!needSort) {
          return onEvents([...events], !!eosedAt)
        }
        events.sort((a, b) => compareEvents(b, a))
        events = keepPageBoundary(events, filter.limit)
        if (!eosed) {
          return onEvents(keepPageBoundary(events.concat(cachedEvents), filter.limit), false)
        }

        if (needSaveToDb) {
          indexedDb.putEvents(
            events.map((evt) => ({ event: evt, relays: this.getEventHints(evt.id) }))
          )
        }
        const timeline = that.timelines.get(key)
        // no cache yet
        if (!timeline || Array.isArray(timeline) || !timeline.refs.length) {
          that.timelines.set(key, {
            refs: events.slice(0, TIMELINE_MAX_REFS).map((evt) => [evt.id, evt.created_at]),
            filter,
            urls
          })
          return onEvents([...events], true)
        }

        // Prevent concurrent requests from duplicating the same event
        const firstRefCreatedAt = timeline.refs[0][1]
        const newRefs = events
          .filter((evt) => evt.created_at > firstRefCreatedAt)
          .map((evt) => [evt.id, evt.created_at] as TTimelineRef)

        if (events.length >= filter.limit) {
          // if new refs are more than limit, means old refs are too old, replace them
          timeline.refs = newRefs.slice(0, TIMELINE_MAX_REFS)
          onEvents([...events], true)
        } else {
          // merge new refs with old refs
          timeline.refs = newRefs.concat(timeline.refs).slice(0, TIMELINE_MAX_REFS)
          onEvents(keepPageBoundary(events.concat(cachedEvents), filter.limit), true)
        }
      },
      onclose: onClose
    })

    return {
      timelineKey: key,
      closer: () => {
        onEvents = () => {}
        onNew = () => {}
        subCloser.close()
      }
    }
  }

  private async _loadMoreTimeline(key: string, until: number, limit: number) {
    const timeline = this.timelines.get(key)
    if (!timeline || Array.isArray(timeline)) return []

    const { filter, urls, refs } = timeline
    const startIdx = refs.findIndex(([, createdAt]) => createdAt <= until)
    // Callers use the last event's timestamp minus one as the next cursor.
    // Include all cached events from that second, even if the page exceeds limit.
    let endIdx = startIdx + limit
    if (startIdx >= 0 && endIdx < refs.length) {
      const boundary = refs[endIdx - 1]?.[1]
      while (endIdx < refs.length && refs[endIdx][1] === boundary) {
        endIdx++
      }
    }
    const cachedEvents =
      startIdx >= 0
        ? ((
            await this.eventDataLoader.loadMany(refs.slice(startIdx, endIdx).map(([id]) => id))
          ).filter((evt) => !!evt && !(evt instanceof Error)) as NEvent[])
        : []
    if (cachedEvents.length >= limit) {
      return cachedEvents
    }

    const cachedBoundary = cachedEvents.at(-1)?.created_at
    const remaining = limit - cachedEvents.length
    // Include the oldest cached second to find other events from that second.
    // Budget extra slots for cached IDs the relay may send back.
    const overlapIds = new Set(
      cachedEvents.filter((event) => event.created_at === cachedBoundary).map(({ id }) => id)
    )
    let events = await this.query(urls, {
      ...filter,
      until: cachedBoundary ?? until,
      limit: remaining + overlapIds.size
    })
    events = events.filter(({ id }) => !overlapIds.has(id))
    events.forEach((evt) => {
      this.addEventToCache(evt)
    })
    events.sort((a, b) => compareEvents(b, a))
    events = keepPageBoundary(events, remaining)

    // Read the cache tail after the query in case another request extended it.
    // Append older events and add only unseen IDs from the current tail second.
    const lastRefCreatedAt = refs.at(-1)?.[1] ?? dayjs().unix()
    const lastSecondIds = new Set(
      refs.filter(([, time]) => time === lastRefCreatedAt).map(([id]) => id)
    )
    const newRefs = events
      .filter(
        ({ id, created_at }) =>
          created_at < lastRefCreatedAt ||
          (created_at === lastRefCreatedAt && !lastSecondIds.has(id))
      )
      .map((evt) => [evt.id, evt.created_at] as TTimelineRef)
    refs.push(...newRefs)
    // New IDs from the tail second may sort before the cached IDs at that time.
    if (newRefs[0]?.[1] === lastRefCreatedAt) {
      refs.sort(([idA, timeA], [idB, timeB]) => timeB - timeA || idA.localeCompare(idB))
    }
    if (refs.length > TIMELINE_MAX_REFS) {
      refs.length = TIMELINE_MAX_REFS
    }

    // Cached and fetched IDs can interleave within the second they share.
    const page = [...cachedEvents, ...events]
    return overlapIds.size > 0 ? page.sort((a, b) => compareEvents(b, a)) : page
  }

  /** =========== Event =========== */

  getSeenEventRelays(eventId: string) {
    return this.pool.getSeenRelays(eventId)
  }

  getSeenEventRelayUrls(eventId: string) {
    return Array.from(
      new Set([
        ...this.getSeenEventRelays(eventId).map((relay) => relay.url),
        ...(this.externalSeenOn.get(eventId) || [])
      ])
    )
  }

  getEventHints(eventId: string) {
    return this.getSeenEventRelayUrls(eventId).filter((url) => !isLocalNetworkUrl(url))
  }

  getEventHint(eventId: string) {
    return this.getSeenEventRelayUrls(eventId).find((url) => !isLocalNetworkUrl(url)) ?? ''
  }

  trackEventSeenOn(eventId: string, relay: IRelay) {
    this.pool.trackEventSeen(eventId, relay)
  }

  trackEventExternalSeenOn(eventId: string, relayUrls: string[]) {
    let set = this.externalSeenOn.get(eventId)
    if (!set) {
      set = new Set()
      this.externalSeenOn.set(eventId, set)
    }
    relayUrls.forEach((url) => set.add(url))
  }

  private async query(
    urls: string[],
    filter: Filter | Filter[],
    onevent?: (evt: NEvent) => void,
    onReadComplete?: (url: string) => void
  ) {
    return await new Promise<NEvent[]>((resolve) => {
      const events: NEvent[] = []
      const sub = this.subscribe(urls, filter, {
        onevent(evt) {
          onevent?.(evt)
          events.push(evt)
        },
        onReadComplete,
        oneose: (eosed) => {
          if (eosed) {
            sub.close()
            resolve(events)
          }
        },
        onAllClose: () => {
          resolve(events)
        }
      })
    })
  }

  /** Read a snapshot without treating a terminal failure or synthetic EOSE as complete. */
  async fetchEventSnapshot(urls: string[], filter: Filter) {
    const relays = [...new Set(urls)]
    return new Promise<{ events: NEvent[]; complete: boolean }>((resolve) => {
      const events: NEvent[] = []
      const completed = new Set<string>()
      const sub = this.subscribe(relays, filter, {
        onevent: (event) => events.push(event),
        onReadComplete: (url) => completed.add(url),
        oneose: (settled) => {
          if (!settled) return
          sub.close()
          resolve({ events, complete: relays.length > 0 && completed.size === relays.length })
        }
      })
    })
  }

  async fetchEvents(
    urls: string[],
    filter: Filter | Filter[],
    {
      onevent,
      onReadComplete,
      cache = false
    }: {
      onevent?: (evt: NEvent) => void
      onReadComplete?: (url: string) => void
      cache?: boolean
    } = {}
  ) {
    const relays = Array.from(new Set(urls))
    const events = await this.query(
      relays.length > 0 ? relays : getDefaultRelayUrls(),
      filter,
      onevent,
      onReadComplete
    )

    // Dedup events from multiple relays
    const seen = new Set<string>()
    let deduped = events.filter((evt) => {
      if (seen.has(evt.id)) return false
      seen.add(evt.id)
      return true
    })

    // Sort desc by created_at and trim to limit
    const limit = Array.isArray(filter) ? undefined : filter.limit
    if (limit) {
      deduped.sort((a, b) => b.created_at - a.created_at)
      deduped = deduped.slice(0, limit)
    }

    if (cache) {
      deduped.forEach((evt) => {
        this.addEventToCache(evt)
      })
    }
    return deduped
  }

  fetchGroupMetadata(groupId: string, relayUrls: string[]): Promise<NEvent | undefined> {
    if (!groupId || !relayUrls.length) return Promise.resolve(undefined)

    // Group IDs are scoped to their hosting relays, not globally unique.
    const urls = Array.from(new Set(relayUrls)).sort()
    const key = JSON.stringify([groupId, urls])
    const cached = this.groupMetadataCache.get(key)
    if (cached) return cached

    const promise = this.fetchEvents(
      urls,
      { kinds: [ExtendedKind.GROUP_METADATA], '#d': [groupId], limit: 1 },
      { cache: true }
    )
      .then(([event]) => event)
      .catch((error) => {
        this.groupMetadataCache.delete(key)
        throw error
      })
    this.groupMetadataCache.set(key, promise)
    return promise
  }

  async fetchEvent(id: string): Promise<NEvent | undefined> {
    let eventId = /^[0-9a-f]{64}$/.test(id) ? id : undefined
    let coordinate: string | undefined
    if (!eventId) {
      if (/^\d+:[0-9a-f]{64}:/.test(id)) {
        // Raw replaceable coordinate (kind:pubkey:d-tag), as found in a/A tags
        coordinate = id
      } else {
        const { type, data } = nip19.decode(id)
        switch (type) {
          case 'note':
            eventId = data
            break
          case 'nevent':
            eventId = data.id
            break
          case 'naddr':
            coordinate = getReplaceableCoordinate(data.kind, data.pubkey, data.identifier)
            break
        }
      }
    }
    if (coordinate) {
      const cache = this.replaceableEventCacheMap.get(coordinate)
      if (cache) {
        return cache
      }
      const indexedDbCache = await indexedDb.getReplaceableEventByCoordinate(coordinate)
      if (indexedDbCache) {
        this.replaceableEventCacheMap.set(coordinate, indexedDbCache)
        return indexedDbCache
      }
    } else if (eventId) {
      const cachedEvent = await this.eventCacheMap.get(eventId)
      if (cachedEvent) return cachedEvent

      const cacheFromIndexedDb = await indexedDb.getEventById(eventId)
      if (cacheFromIndexedDb) {
        this.trackEventExternalSeenOn(eventId, cacheFromIndexedDb.relays)
        this.addEventToCache(cacheFromIndexedDb.event)
        return cacheFromIndexedDb.event
      }
    }
    const pending = this.eventDataLoader.load(id)
    const cached = this.eventCacheMap.get(id)
    const event = await pending
    // Keep successful lookups and let callers retry a target that was unavailable.
    if (!event && this.eventCacheMap.get(id) === cached) this.eventDataLoader.clear(id)
    return event
  }

  addEventToCache(event: NEvent) {
    // A previous lookup may have cached `undefined`. A concrete event received
    // later must replace that miss so ID-based thread readers can resolve it.
    this.eventDataLoader.clear(event.id).prime(event.id, Promise.resolve(event))
    if (isReplaceableEvent(event.kind)) {
      const coordinate = getReplaceableCoordinateFromEvent(event)
      const cachedEvent = this.replaceableEventCacheMap.get(coordinate)
      if (!cachedEvent || compareEvents(event, cachedEvent) > 0) {
        this.replaceableEventCacheMap.set(coordinate, event)
      }
    }
  }

  getReplaeableEventFromCache(coordinate: string): NEvent | undefined {
    return this.replaceableEventCacheMap.get(coordinate)
  }

  private async fetchEventById(relayUrls: string[], id: string): Promise<NEvent | undefined> {
    const event = await this.fetchEventFromBigRelaysDataloader.load(id)
    if (event) {
      return event
    }

    return this.fetchEventFromRelays(filterOutBigRelays(relayUrls), { ids: [id], limit: 1 })
  }

  private async _fetchEvent(id: string): Promise<NEvent | undefined> {
    let filter: Filter | undefined
    let relays: string[] = []
    let author: string | undefined
    if (/^[0-9a-f]{64}$/.test(id)) {
      filter = { ids: [id] }
    } else {
      const { type, data } = nip19.decode(id)
      switch (type) {
        case 'note':
          filter = { ids: [data] }
          break
        case 'nevent':
          filter = { ids: [data.id] }
          if (data.relays) relays = data.relays
          if (data.author) author = data.author
          break
        case 'naddr':
          filter = {
            authors: [data.pubkey],
            kinds: [data.kind],
            limit: 1
          }
          author = data.pubkey
          if (data.identifier) {
            filter['#d'] = [data.identifier]
          }
          if (data.relays) relays = data.relays
      }
    }
    if (!filter) {
      throw new Error('Invalid id')
    }

    let event: NEvent | undefined
    if (filter.ids?.length) {
      event = await this.fetchEventById(relays, filter.ids[0])
    }

    if (!event && author) {
      if (!relays.length) {
        const relayList = await this.fetchRelayList(author)
        relays = relayList.write.slice(0, 5)
      }
      event = await this.fetchEventFromRelays(relays, filter)
    }

    if (event && event.id !== id) {
      this.addEventToCache(event)
    }

    if (event && !isReplaceableEvent(event.kind)) {
      indexedDb.putEvents([{ event, relays: this.getEventHints(event.id) }])
    }

    return event
  }

  private async fetchEventFromRelays(relayUrls: string[], filter: Filter) {
    if (!relayUrls.length) return

    const events = await this.query(relayUrls, filter)
    return events.sort((a, b) => b.created_at - a.created_at)[0]
  }

  private async fetchEventsFromBigRelays(ids: readonly string[]) {
    const events = await this.query(getDefaultRelayUrls(), {
      ids: Array.from(new Set(ids)),
      limit: ids.length
    })
    const eventsMap = new Map<string, NEvent>()
    for (const event of events) {
      eventsMap.set(event.id, event)
    }

    return ids.map((id) => eventsMap.get(id))
  }

  /** =========== Following favorite relays =========== */

  private followingFavoriteRelaysCache = new LRUCache<string, Promise<[string, string[]][]>>({
    max: 10,
    fetchMethod: this._fetchFollowingFavoriteRelays.bind(this)
  })

  async fetchFollowingFavoriteRelays(pubkey: string) {
    return this.followingFavoriteRelaysCache.fetch(pubkey)
  }

  private async _fetchFollowingFavoriteRelays(pubkey: string) {
    const fetchNewData = async () => {
      const followings = await this.fetchFollowings(pubkey)
      const events = await this.fetchEvents(getDefaultRelayUrls(), {
        authors: followings,
        kinds: [ExtendedKind.FAVORITE_RELAYS, kinds.Relaysets],
        limit: 1000
      })
      const alreadyExistsFavoriteRelaysPubkeySet = new Set<string>()
      const alreadyExistsRelaySetsPubkeySet = new Set<string>()
      const uniqueEvents: NEvent[] = []
      events
        .sort((a, b) => b.created_at - a.created_at)
        .forEach((event) => {
          if (event.kind === ExtendedKind.FAVORITE_RELAYS) {
            if (alreadyExistsFavoriteRelaysPubkeySet.has(event.pubkey)) return
            alreadyExistsFavoriteRelaysPubkeySet.add(event.pubkey)
          } else if (event.kind === kinds.Relaysets) {
            if (alreadyExistsRelaySetsPubkeySet.has(event.pubkey)) return
            alreadyExistsRelaySetsPubkeySet.add(event.pubkey)
          } else {
            return
          }
          uniqueEvents.push(event)
        })

      const relayMap = new Map<string, Set<string>>()
      uniqueEvents.forEach((event) => {
        event.tags.forEach(([tagName, tagValue]) => {
          if (tagName === 'relay' && tagValue && isWebsocketUrl(tagValue)) {
            const url = normalizeUrl(tagValue)
            relayMap.set(url, (relayMap.get(url) || new Set()).add(event.pubkey))
          }
        })
      })
      const relayMapEntries = Array.from(relayMap.entries())
        .sort((a, b) => b[1].size - a[1].size)
        .map(([url, pubkeys]) => [url, Array.from(pubkeys)]) as [string, string[]][]

      indexedDb.putFollowingFavoriteRelays(pubkey, relayMapEntries)
      return relayMapEntries
    }

    const cached = await indexedDb.getFollowingFavoriteRelays(pubkey)
    if (cached) {
      fetchNewData()
      return cached
    }
    return fetchNewData()
  }

  /** =========== Followings =========== */

  async initUserIndexFromFollowings(pubkey: string, signal: AbortSignal) {
    const followings = await this.fetchFollowings(pubkey, false)
    for (let i = 0; i * 20 < followings.length; i++) {
      if (signal.aborted) return
      await Promise.all(
        followings.slice(i * 20, (i + 1) * 20).map((pubkey) => this.fetchProfile(pubkey, false))
      )
      await new Promise((resolve) => setTimeout(resolve, 1000))
    }
  }

  /** =========== Profile =========== */

  async searchNpubsFromLocal(query: string, limit: number = 100) {
    const result = await this.userIndex.searchAsync(query.normalize('NFKD'), { limit })
    return result.map((pubkey) => pubkeyToNpub(pubkey as string)).filter(Boolean) as string[]
  }

  async searchProfilesFromLocal(query: string, limit: number = 100) {
    const npubs = await this.searchNpubsFromLocal(query, limit)
    const profiles = await Promise.all(npubs.map((npub) => this.fetchProfile(npub)))
    return profiles.filter((profile) => !!profile) as TProfile[]
  }

  private async addUsernameToIndex(profileEvent: NEvent) {
    try {
      const profileObj = JSON.parse(profileEvent.content)
      const text = [
        profileObj.display_name?.trim() ?? '',
        profileObj.name?.trim() ?? '',
        profileObj.nip05
          ?.split('@')
          .map((s: string) => s.trim())
          .join(' ') ?? ''
      ]
        .join(' ')
        .normalize('NFKD')
      if (!text) return

      await this.userIndex.addAsync(profileEvent.pubkey, text)
    } catch {
      return
    }
  }

  private async _fetchProfileEvent(id: string): Promise<NEvent | undefined> {
    let pubkey: string | undefined
    let relays: string[] = []
    if (/^[0-9a-f]{64}$/.test(id)) {
      pubkey = id
    } else {
      const { data, type } = nip19.decode(id)
      switch (type) {
        case 'npub':
          pubkey = data
          break
        case 'nprofile':
          pubkey = data.pubkey
          if (data.relays) relays = data.relays
          break
      }
    }

    if (!pubkey) {
      throw new Error('Invalid id')
    }

    const profileFromBigRelays = await this.replaceableEventFromBigRelaysDataloader.load({
      pubkey,
      kind: kinds.Metadata
    })
    if (profileFromBigRelays) {
      this.addUsernameToIndex(profileFromBigRelays)
      return profileFromBigRelays
    }

    // If the user has a relay list, try those relays first
    if (!relays.length) {
      const relayList = await this.fetchRelayList(pubkey)
      relays = filterOutBigRelays(relayList.write).slice(0, 5)
    }

    // If the user has no relay list, try current relays
    if (!relays.length) {
      relays = filterOutBigRelays(this.browsingRelays)
    }

    const profileEvent = await this.fetchEventFromRelays(relays, {
      authors: [pubkey],
      kinds: [kinds.Metadata],
      limit: 1
    })

    if (profileEvent) {
      this.addUsernameToIndex(profileEvent)
      indexedDb.putReplaceableEvent(profileEvent)
    }

    return profileEvent
  }

  private profileDataloader = new DataLoader<string, TProfile | null, string>(
    async (ids) => {
      const results = await Promise.allSettled(ids.map((id) => this._fetchProfile(id)))
      return results.map((res) => (res.status === 'fulfilled' ? res.value : null))
    },
    {
      cacheMap: new BoundedMap<string, Promise<TProfile | null>>({
        maxSize: PROFILE_CACHE_MAX_SIZE
      })
    }
  )

  async fetchProfile(id: string, skipCache = false): Promise<TProfile | null> {
    if (skipCache) {
      return this._fetchProfile(id)
    }

    const pubkey = userIdToPubkey(id, true)
    const localProfileEvent = await indexedDb.getReplaceableEvent(pubkey, kinds.Metadata)
    if (localProfileEvent) {
      if (localProfileEvent.created_at < dayjs().subtract(3, 'day').unix()) {
        this.profileDataloader.load(id) // update cache in background
      }
      const localProfile = getProfileFromEvent(localProfileEvent)
      return localProfile
    }
    return await this.profileDataloader.load(id)
  }

  private async _fetchProfile(id: string): Promise<TProfile | null> {
    const profileEvent = await this._fetchProfileEvent(id)
    if (profileEvent) {
      return getProfileFromEvent(profileEvent)
    }

    try {
      const pubkey = userIdToPubkey(id)
      return { pubkey, npub: pubkeyToNpub(pubkey) ?? '', username: formatPubkey(pubkey) }
    } catch {
      return null
    }
  }

  async updateProfileEventCache(event: NEvent) {
    await Promise.allSettled([
      this.updateReplaceableEventFromBigRelaysCache(event),
      this.addUsernameToIndex(event)
    ])
  }

  /** =========== Relay list =========== */

  async fetchRelayList(pubkey: string): Promise<TRelayList> {
    const [relayList] = await this.fetchRelayLists([pubkey])
    return relayList
  }

  async fetchRelayLists(pubkeys: string[]): Promise<TRelayList[]> {
    const relayEvents = await this.fetchReplaceableEventsFromBigRelays(pubkeys, kinds.RelayList)

    return relayEvents.map((event) => {
      if (event) {
        // Publication can be the first lookup to see an updated mailbox in IndexedDB.
        if (event.pubkey === this.pubkey) this.onRelayList?.(event)
        return getRelayListFromEvent(event, storage.getFilterOutOnionRelays(), (url) =>
          this.isAllowedUserRelay(url, event.pubkey)
        )
      }
      const defaultRelays = getDefaultRelayUrls()
      return {
        write: defaultRelays,
        read: defaultRelays,
        originalRelays: []
      }
    })
  }

  async forceUpdateRelayListEvent(pubkey: string) {
    await this.replaceableEventFromBigRelaysBatchLoadFn([{ pubkey, kind: kinds.RelayList }])
  }

  async updateRelayListCache(event: NEvent) {
    return await this.updateReplaceableEventFromBigRelaysCache(event)
  }

  /** =========== Replaceable event from big relays dataloader =========== */

  private replaceableEventFromBigRelaysDataloader = new DataLoader<
    { pubkey: string; kind: number },
    NEvent | null,
    string
  >(this.replaceableEventFromBigRelaysBatchLoadFn.bind(this), {
    batchScheduleFn: (callback) => setTimeout(callback, 50),
    maxBatchSize: 500,
    cacheKeyFn: ({ pubkey, kind }) => `${pubkey}:${kind}`,
    cacheMap: new BoundedMap<string, Promise<NEvent | null>>({
      maxSize: REPLACEABLE_EVENT_CACHE_MAX_SIZE
    })
  })

  private async replaceableEventFromBigRelaysBatchLoadFn(
    params: readonly { pubkey: string; kind: number }[]
  ) {
    const groups = new Map<number, string[]>()
    params.forEach(({ pubkey, kind }) => {
      if (!groups.has(kind)) {
        groups.set(kind, [])
      }
      groups.get(kind)!.push(pubkey)
    })

    const eventsMap = new Map<string, NEvent>()
    await Promise.allSettled(
      Array.from(groups.entries()).map(async ([kind, pubkeys]) => {
        const events = await this.query(getDefaultRelayUrls(), {
          authors: pubkeys,
          kinds: [kind]
        })

        for (const event of events) {
          const key = `${event.pubkey}:${event.kind}`
          const existing = eventsMap.get(key)
          if (!existing || existing.created_at < event.created_at) {
            eventsMap.set(key, event)
          }
        }
      })
    )

    return params.map(({ pubkey, kind }) => {
      const key = `${pubkey}:${kind}`
      const event = eventsMap.get(key)
      if (event) {
        // Profile refreshes and background lookups also discover the account's relay list.
        if (kind === kinds.RelayList && pubkey === this.pubkey) this.onRelayList?.(event)
        indexedDb.putReplaceableEvent(event)
        return event
      } else {
        indexedDb.putNullReplaceableEvent(pubkey, kind)
        return null
      }
    })
  }

  private async fetchReplaceableEventsFromBigRelays(pubkeys: string[], kind: number) {
    const events = await indexedDb.getManyReplaceableEvents(pubkeys, kind)
    const nonExistingPubkeyIndexMap = new Map<string, number>()
    const existingPubkeys: string[] = []
    pubkeys.forEach((pubkey, i) => {
      if (events[i] === undefined) {
        nonExistingPubkeyIndexMap.set(pubkey, i)
      } else {
        existingPubkeys.push(pubkey)
      }
    })
    const newEvents = await this.replaceableEventFromBigRelaysDataloader.loadMany(
      Array.from(nonExistingPubkeyIndexMap.keys()).map((pubkey) => ({ pubkey, kind }))
    )
    newEvents.forEach((event) => {
      if (event && !(event instanceof Error)) {
        const index = nonExistingPubkeyIndexMap.get(event.pubkey)
        if (index !== undefined) {
          events[index] = event
        }
      }
    })

    this.replaceableEventFromBigRelaysDataloader.loadMany(
      existingPubkeys.map((pubkey) => ({ pubkey, kind }))
    ) // update cache in background

    return events
  }

  private async updateReplaceableEventFromBigRelaysCache(event: NEvent) {
    const newEvent = await indexedDb.putReplaceableEvent(event)
    if (newEvent.id !== event.id) {
      return newEvent
    }

    this.replaceableEventFromBigRelaysDataloader.clear({ pubkey: event.pubkey, kind: event.kind })
    this.replaceableEventFromBigRelaysDataloader.prime(
      { pubkey: event.pubkey, kind: event.kind },
      Promise.resolve(event)
    )
    return newEvent
  }

  /** =========== Replaceable event dataloader =========== */

  private replaceableEventDataLoader = new DataLoader<
    { pubkey: string; kind: number; d?: string },
    NEvent | null,
    string
  >(this.replaceableEventBatchLoadFn.bind(this), {
    cacheKeyFn: ({ pubkey, kind, d }) => `${kind}:${pubkey}:${d ?? ''}`,
    cacheMap: new BoundedMap<string, Promise<NEvent | null>>({
      maxSize: REPLACEABLE_EVENT_CACHE_MAX_SIZE
    })
  })

  private async replaceableEventBatchLoadFn(
    params: readonly { pubkey: string; kind: number; d?: string }[]
  ) {
    const groups = new Map<string, { kind: number; d?: string }[]>()
    params.forEach(({ pubkey, kind, d }) => {
      if (!groups.has(pubkey)) {
        groups.set(pubkey, [])
      }
      groups.get(pubkey)!.push({ kind: kind, d })
    })

    const eventMap = new Map<string, NEvent | null>()
    await Promise.allSettled(
      Array.from(groups.entries()).map(async ([pubkey, _params]) => {
        const groupByKind = new Map<number, string[]>()
        _params.forEach(({ kind, d }) => {
          if (!groupByKind.has(kind)) {
            groupByKind.set(kind, [])
          }
          if (d) {
            groupByKind.get(kind)!.push(d)
          }
        })
        const filters = Array.from(groupByKind.entries()).map(
          ([kind, dList]) =>
            (dList.length > 0
              ? {
                  authors: [pubkey],
                  kinds: [kind],
                  '#d': dList
                }
              : { authors: [pubkey], kinds: [kind] }) as Filter
        )
        const relayList = await this.fetchRelayList(pubkey)
        const relays = relayList.write.concat(getDefaultRelayUrls()).slice(0, 5)
        const events = await this.query(relays, filters)

        for (const event of events) {
          const key = getReplaceableCoordinateFromEvent(event)
          const existing = eventMap.get(key)
          if (!existing || existing.created_at < event.created_at) {
            eventMap.set(key, event)
          }
        }
      })
    )

    return params.map(({ pubkey, kind, d }) => {
      const key = `${kind}:${pubkey}:${d ?? ''}`
      const event = eventMap.get(key)
      if (kind === kinds.Pinlist) return event ?? null

      if (event) {
        indexedDb.putReplaceableEvent(event)
        return event
      } else {
        indexedDb.putNullReplaceableEvent(pubkey, kind, d)
        return null
      }
    })
  }

  private async fetchReplaceableEvent(
    pubkey: string,
    kind: number,
    d?: string,
    updateCache = true,
    skipCache = false
  ) {
    if (!skipCache) {
      const storedEvent = await indexedDb.getReplaceableEvent(pubkey, kind, d)
      if (storedEvent !== undefined) {
        if (updateCache) {
          this.replaceableEventDataLoader.load({ pubkey, kind, d }) // update cache in background
        }
        return storedEvent
      }
    }

    this.replaceableEventDataLoader.clear({ pubkey, kind, d })
    return await this.replaceableEventDataLoader.load({ pubkey, kind, d })
  }

  private async updateReplaceableEventCache(event: NEvent) {
    const newEvent = await indexedDb.putReplaceableEvent(event)
    if (newEvent.id !== event.id) {
      return
    }

    this.replaceableEventDataLoader.clear({ pubkey: event.pubkey, kind: event.kind })
    this.replaceableEventDataLoader.prime(
      { pubkey: event.pubkey, kind: event.kind },
      Promise.resolve(event)
    )
  }

  /** =========== Replaceable event =========== */

  async fetchDmRelaysEvent(pubkey: string, updateCache = true, skipCache = false) {
    return await this.fetchReplaceableEvent(
      pubkey,
      ExtendedKind.DM_RELAYS,
      undefined,
      updateCache,
      skipCache
    )
  }

  async fetchDmRelays(pubkey: string, updateCache = true) {
    const dmRelayListEvent = await this.fetchDmRelaysEvent(pubkey, updateCache)
    const urls = dmRelayListEvent
      ? Array.from(
          new Set(
            dmRelayListEvent.tags
              .filter((tag) => tag[0] === 'relay' && tag[1])
              .map((tag) => normalizeUrl(tag[1]))
              .filter((url) => !!url && this.isAllowedUserRelay(url, pubkey))
          )
        )
      : []
    return urls
  }

  async fetchEncryptionKeyAnnouncementEvent(pubkey: string, updateCache = true, skipCache = false) {
    return await this.fetchReplaceableEvent(
      pubkey,
      ExtendedKind.ENCRYPTION_KEY_ANNOUNCEMENT,
      undefined,
      updateCache,
      skipCache
    )
  }

  async updateEncryptionKeyAnnouncementCache(evt: NEvent) {
    await this.updateReplaceableEventCache(evt)
  }

  async updateEmojiSetCache(evt: NEvent) {
    await this.updateReplaceableEventCache(evt)
  }

  async fetchFollowListEvent(pubkey: string, updateCache = true) {
    return await this.fetchReplaceableEvent(pubkey, kinds.Contacts, undefined, updateCache)
  }

  async fetchFollowings(pubkey: string, updateCache = true) {
    const followListEvent = await this.fetchFollowListEvent(pubkey, updateCache)
    return followListEvent ? getPubkeysFromPTags(followListEvent.tags) : []
  }

  async updateFollowListCache(evt: NEvent) {
    await this.updateReplaceableEventCache(evt)
  }

  async fetchMuteListEvent(pubkey: string, skipCache = false) {
    return await this.fetchReplaceableEvent(pubkey, kinds.Mutelist, undefined, true, skipCache)
  }

  async fetchBookmarkListEvent(pubkey: string) {
    return this.fetchReplaceableEvent(pubkey, kinds.BookmarkList)
  }

  async fetchInstalledCommandsEvent(pubkey: string) {
    return this.fetchReplaceableEvent(
      pubkey,
      ExtendedKind.NIP_CD_INSTALLED_COMMANDS,
      undefined,
      true,
      true
    )
  }

  async fetchBlossomServerListEvent(pubkey: string) {
    return await this.fetchReplaceableEvent(pubkey, ExtendedKind.BLOSSOM_SERVER_LIST)
  }

  async fetchBlossomServerList(pubkey: string) {
    const evt = await this.fetchBlossomServerListEvent(pubkey)
    return evt ? getServersFromServerTags(evt.tags) : []
  }

  async fetchPinListEvent(pubkey: string) {
    return this.fetchReplaceableEvent(pubkey, kinds.Pinlist)
  }

  async fetchUserEmojiListEvent(pubkey: string) {
    return this.fetchReplaceableEvent(pubkey, kinds.UserEmojiList)
  }

  async fetchPinnedUsersList(pubkey: string) {
    return this.fetchReplaceableEvent(pubkey, ExtendedKind.PINNED_USERS)
  }

  async updateBlossomServerListEventCache(evt: NEvent) {
    await this.updateReplaceableEventCache(evt)
  }

  async fetchEmojiSetEvents(pointers: string[], updateCacheInBackground = true) {
    const params = pointers
      .map((pointer) => {
        const [kindStr, pubkey, d = ''] = pointer.split(':')
        if (!pubkey || !kindStr) return null

        const kind = parseInt(kindStr, 10)
        if (kind !== kinds.Emojisets) return null

        return { pubkey, kind, d }
      })
      .filter(Boolean) as { pubkey: string; kind: number; d: string }[]
    return await Promise.all(
      params.map(({ pubkey, kind, d }) =>
        this.fetchReplaceableEvent(pubkey, kind, d, updateCacheInBackground)
      )
    )
  }

  // ================= Utils =================

  async generateSubRequestsForPubkeys(pubkeys: string[], myPubkey?: string | null) {
    // If many websocket connections are initiated simultaneously, it will be
    // very slow on Safari (for unknown reason)
    if (isSafari()) {
      let urls = getDefaultRelayUrls()
      if (myPubkey) {
        const relayList = await this.fetchRelayList(myPubkey)
        urls = relayList.read.concat(getDefaultRelayUrls()).slice(0, 5)
      }
      return [{ urls, filter: { authors: pubkeys } }]
    }

    const relayLists = await this.fetchRelayLists(pubkeys)
    const group: Record<string, Set<string>> = {}
    relayLists.forEach((relayList, index) => {
      relayList.write.slice(0, 4).forEach((url) => {
        if (!group[url]) {
          group[url] = new Set()
        }
        group[url].add(pubkeys[index])
      })
    })

    const relayCount = Object.keys(group).length
    const coveredCount = new Map<string, number>()
    Object.entries(group)
      .sort(([, a], [, b]) => b.size - a.size)
      .forEach(([url, pubkeys]) => {
        if (
          relayCount > 10 &&
          pubkeys.size < 10 &&
          Array.from(pubkeys).every((pubkey) => (coveredCount.get(pubkey) ?? 0) >= 2)
        ) {
          delete group[url]
        } else {
          pubkeys.forEach((pubkey) => {
            coveredCount.set(pubkey, (coveredCount.get(pubkey) ?? 0) + 1)
          })
        }
      })

    return Object.entries(group).map(([url, authors]) => ({
      urls: [url],
      filter: { authors: Array.from(authors) }
    }))
  }
}

const instance = ClientService.getInstance()
export default instance
