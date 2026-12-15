import { ExtendedKind } from '@/constants'
import { compareEvents, isReplaceableEvent } from '@/lib/event'
import { isPreferredNipCdCatalog } from '@/lib/nip-cd'
import { tagNameEquals } from '@/lib/tag'
import { TDmConversation, TDmMessage, TGifRecord, TRelayInfo } from '@/types'
import { TPostDraft } from '@/types/post-draft'
import { mergeRelayObservationRecord, RelayObservationRecord } from '@/lib/relay-observation'
import dayjs from 'dayjs'
import { Event, Filter, kinds, matchFilters } from 'nostr-tools'

export type TNipCdCatalogRecord = {
  executor: string
  checkedAt: number
  complete?: boolean
  events: Event[]
}

export const MAX_NIP_CD_CATALOGS = 128

type TValue<T = any> = {
  key: string
  value: T | null
  addedAt: number
}

const StoreNames = {
  RELAY_OBSERVATIONS: 'relayObservations',
  PROFILE_EVENTS: 'profileEvents',
  NIP_CD_CATALOGS: 'nipCdCatalogs',
  NIP_CD_INSTALLED_COMMANDS: 'nipCdInstalledCommands',
  RELAY_LIST_EVENTS: 'relayListEvents',
  FOLLOW_LIST_EVENTS: 'followListEvents',
  MUTE_LIST_EVENTS: 'muteListEvents',
  BOOKMARK_LIST_EVENTS: 'bookmarkListEvents',
  BLOSSOM_SERVER_LIST_EVENTS: 'blossomServerListEvents',
  USER_EMOJI_LIST_EVENTS: 'userEmojiListEvents',
  EMOJI_SET_EVENTS: 'emojiSetEvents',
  PIN_LIST_EVENTS: 'pinListEvents',
  FAVORITE_RELAYS: 'favoriteRelays',
  RELAY_SETS: 'relaySets',
  FOLLOWING_FAVORITE_RELAYS: 'followingFavoriteRelays',
  RELAY_INFOS: 'relayInfos',
  DECRYPTED_CONTENTS: 'decryptedContents',
  PINNED_USERS_EVENTS: 'pinnedUsersEvents',
  EVENTS: 'events',
  DM_CONVERSATIONS: 'dmConversations',
  DM_MESSAGES: 'dmMessages',
  DM_RELAYS_EVENTS: 'dmRelaysEvents',
  ENCRYPTION_KEY_ANNOUNCEMENT_EVENTS: 'encryptionKeyAnnouncementEvents',
  FAVORITE_GIFS: 'favoriteGifs',
  RECENT_GIFS: 'recentGifs',
  POST_DRAFTS: 'postDrafts',
  MUTE_DECRYPTED_TAGS: 'muteDecryptedTags', // deprecated
  RELAY_INFO_EVENTS: 'relayInfoEvents' // deprecated
}

class IndexedDbService {
  static instance: IndexedDbService
  static getInstance(): IndexedDbService {
    if (!IndexedDbService.instance) {
      IndexedDbService.instance = new IndexedDbService()
      IndexedDbService.instance.init()
    }
    return IndexedDbService.instance
  }

  private db: IDBDatabase | null = null
  private initPromise: Promise<void> | null = null

  init(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = new Promise((resolve, reject) => {
        const request = window.indexedDB.open('jumble', 26)

        request.onerror = (event) => {
          reject(event)
        }

        request.onsuccess = () => {
          this.db = request.result
          resolve()
        }

        request.onupgradeneeded = (event) => {
          const db = request.result
          const oldVersion = (event as IDBVersionChangeEvent).oldVersion
          if (!db.objectStoreNames.contains(StoreNames.RELAY_OBSERVATIONS)) {
            db.createObjectStore(StoreNames.RELAY_OBSERVATIONS, { keyPath: 'url' })
          }
          if (!db.objectStoreNames.contains(StoreNames.PROFILE_EVENTS)) {
            db.createObjectStore(StoreNames.PROFILE_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.NIP_CD_CATALOGS)) {
            const catalogStore = db.createObjectStore(StoreNames.NIP_CD_CATALOGS, {
              keyPath: 'executor'
            })
            catalogStore.createIndex('checkedAtIndex', 'checkedAt')
          }
          if (!db.objectStoreNames.contains(StoreNames.NIP_CD_INSTALLED_COMMANDS)) {
            db.createObjectStore(StoreNames.NIP_CD_INSTALLED_COMMANDS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.RELAY_LIST_EVENTS)) {
            db.createObjectStore(StoreNames.RELAY_LIST_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.FOLLOW_LIST_EVENTS)) {
            db.createObjectStore(StoreNames.FOLLOW_LIST_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.MUTE_LIST_EVENTS)) {
            db.createObjectStore(StoreNames.MUTE_LIST_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.BOOKMARK_LIST_EVENTS)) {
            db.createObjectStore(StoreNames.BOOKMARK_LIST_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.DECRYPTED_CONTENTS)) {
            db.createObjectStore(StoreNames.DECRYPTED_CONTENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.FAVORITE_RELAYS)) {
            db.createObjectStore(StoreNames.FAVORITE_RELAYS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.RELAY_SETS)) {
            db.createObjectStore(StoreNames.RELAY_SETS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.FOLLOWING_FAVORITE_RELAYS)) {
            db.createObjectStore(StoreNames.FOLLOWING_FAVORITE_RELAYS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.BLOSSOM_SERVER_LIST_EVENTS)) {
            db.createObjectStore(StoreNames.BLOSSOM_SERVER_LIST_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.USER_EMOJI_LIST_EVENTS)) {
            db.createObjectStore(StoreNames.USER_EMOJI_LIST_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.EMOJI_SET_EVENTS)) {
            db.createObjectStore(StoreNames.EMOJI_SET_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.RELAY_INFOS)) {
            db.createObjectStore(StoreNames.RELAY_INFOS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.PIN_LIST_EVENTS)) {
            db.createObjectStore(StoreNames.PIN_LIST_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.PINNED_USERS_EVENTS)) {
            db.createObjectStore(StoreNames.PINNED_USERS_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.EVENTS)) {
            const feedEventsStore = db.createObjectStore(StoreNames.EVENTS, {
              keyPath: 'event.id'
            })
            feedEventsStore.createIndex('createdAtIndex', 'event.created_at')
          }
          if (!db.objectStoreNames.contains(StoreNames.DM_CONVERSATIONS)) {
            const dmConversationsStore = db.createObjectStore(StoreNames.DM_CONVERSATIONS, {
              keyPath: 'key'
            })
            dmConversationsStore.createIndex('lastMessageAtIndex', 'lastMessageAt')
          }
          if (!db.objectStoreNames.contains(StoreNames.DM_MESSAGES)) {
            const dmMessagesStore = db.createObjectStore(StoreNames.DM_MESSAGES, {
              keyPath: 'id'
            })
            dmMessagesStore.createIndex('participantsCreatedAtIndex', [
              'participantsKey',
              'createdAt'
            ])
          } else {
            const transaction = (request.transaction as IDBTransaction)!
            const dmMessagesStore = transaction.objectStore(StoreNames.DM_MESSAGES)
            if (dmMessagesStore.indexNames.contains('conversationCreatedAtIndex')) {
              dmMessagesStore.deleteIndex('conversationCreatedAtIndex')
            }
            if (dmMessagesStore.indexNames.contains('conversationKeyIndex')) {
              dmMessagesStore.deleteIndex('conversationKeyIndex')
            }
            if (dmMessagesStore.indexNames.contains('createdAtIndex')) {
              dmMessagesStore.deleteIndex('createdAtIndex')
            }
            if (!dmMessagesStore.indexNames.contains('participantsCreatedAtIndex')) {
              dmMessagesStore.createIndex('participantsCreatedAtIndex', [
                'participantsKey',
                'createdAt'
              ])
            }
          }
          if (!db.objectStoreNames.contains(StoreNames.DM_RELAYS_EVENTS)) {
            db.createObjectStore(StoreNames.DM_RELAYS_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.ENCRYPTION_KEY_ANNOUNCEMENT_EVENTS)) {
            db.createObjectStore(StoreNames.ENCRYPTION_KEY_ANNOUNCEMENT_EVENTS, { keyPath: 'key' })
          }
          if (!db.objectStoreNames.contains(StoreNames.FAVORITE_GIFS)) {
            const favoriteGifsStore = db.createObjectStore(StoreNames.FAVORITE_GIFS, {
              keyPath: 'id'
            })
            favoriteGifsStore.createIndex('addedAtIndex', 'addedAt')
          }
          if (!db.objectStoreNames.contains(StoreNames.RECENT_GIFS)) {
            const recentGifsStore = db.createObjectStore(StoreNames.RECENT_GIFS, {
              keyPath: 'id'
            })
            recentGifsStore.createIndex('addedAtIndex', 'addedAt')
          }
          if (!db.objectStoreNames.contains(StoreNames.POST_DRAFTS)) {
            const postDraftsStore = db.createObjectStore(StoreNames.POST_DRAFTS, {
              keyPath: 'id'
            })
            postDraftsStore.createIndex('pubkeyUpdatedAtIndex', ['pubkey', 'updatedAt'])
          }

          if (db.objectStoreNames.contains(StoreNames.RELAY_INFO_EVENTS)) {
            db.deleteObjectStore(StoreNames.RELAY_INFO_EVENTS)
          }
          if (db.objectStoreNames.contains(StoreNames.MUTE_DECRYPTED_TAGS)) {
            db.deleteObjectStore(StoreNames.MUTE_DECRYPTED_TAGS)
          }

          // v19: Clear DM data to re-sync with account-scoped conversation keys
          if (oldVersion > 0 && oldVersion < 19) {
            if (db.objectStoreNames.contains(StoreNames.DM_CONVERSATIONS)) {
              const tx = (request.transaction as IDBTransaction)!
              tx.objectStore(StoreNames.DM_CONVERSATIONS).clear()
            }
            if (db.objectStoreNames.contains(StoreNames.DM_MESSAGES)) {
              const tx = (request.transaction as IDBTransaction)!
              tx.objectStore(StoreNames.DM_MESSAGES).clear()
            }
            window.localStorage.removeItem('dmDeletedConversationsMap')
          }

          // v20: Re-key dmMessages from per-account conversationKey to order-independent
          // participantsKey (sorted pubkeys), and migrate the soft-delete state from
          // localStorage.dmDeletedConversationsMap onto the dmConversations records.
          if (oldVersion > 0 && oldVersion >= 19 && oldVersion < 20) {
            const tx = (request.transaction as IDBTransaction)!

            if (db.objectStoreNames.contains(StoreNames.DM_MESSAGES)) {
              const store = tx.objectStore(StoreNames.DM_MESSAGES)
              store.openCursor().onsuccess = (ev) => {
                const cursor = (ev.target as IDBRequest).result as IDBCursorWithValue | null
                if (!cursor) return
                const record = cursor.value as TDmMessage & { conversationKey?: string }
                if (!record.participantsKey && record.conversationKey) {
                  const parts = record.conversationKey.split(':')
                  if (parts.length === 2 && parts[0] && parts[1]) {
                    record.participantsKey = [parts[0], parts[1]].sort().join(':')
                    delete record.conversationKey
                    cursor.update(record)
                  }
                }
                cursor.continue()
              }
            }

            let deletedMap: Record<string, number> = {}
            try {
              const raw = window.localStorage.getItem('dmDeletedConversationsMap')
              if (raw) {
                const parsed = JSON.parse(raw)
                if (parsed && typeof parsed === 'object') deletedMap = parsed
              }
            } catch {
              // ignore
            }

            if (db.objectStoreNames.contains(StoreNames.DM_CONVERSATIONS)) {
              const store = tx.objectStore(StoreNames.DM_CONVERSATIONS)
              store.openCursor().onsuccess = (ev) => {
                const cursor = (ev.target as IDBRequest).result as IDBCursorWithValue | null
                if (!cursor) return
                const conv = cursor.value as TDmConversation
                const delAt = deletedMap[conv.key]
                if (typeof delAt === 'number') {
                  conv.deletedAt = delAt
                  conv.deleted = (conv.lastMessageAt ?? 0) <= delAt
                  cursor.update(conv)
                }
                cursor.continue()
              }
            }

            window.localStorage.removeItem('dmDeletedConversationsMap')
          }

          // v22: TGifRecord schema changed (dropped previewUrl, url tier
          // switched from hd to xs). Old records carry stale URLs that no
          // longer cache-hit against the picker, so wipe favorites and
          // recents to force a fresh pick.
          if (oldVersion >= 21 && oldVersion < 22) {
            if (db.objectStoreNames.contains(StoreNames.FAVORITE_GIFS)) {
              const tx = (request.transaction as IDBTransaction)!
              tx.objectStore(StoreNames.FAVORITE_GIFS).clear()
            }
            if (db.objectStoreNames.contains(StoreNames.RECENT_GIFS)) {
              const tx = (request.transaction as IDBTransaction)!
              tx.objectStore(StoreNames.RECENT_GIFS).clear()
            }
          }

          this.db = db
        }
      })
      setTimeout(() => {
        this.cleanUpOldEvents()
        this.cleanUp()
      }, 1000 * 30) // 30 seconds after initialization
    }
    return this.initPromise
  }

  async putNullReplaceableEvent(pubkey: string, kind: number, d?: string) {
    const storeName = this.getStoreNameByKind(kind)
    if (!storeName) {
      return Promise.reject('store name not found')
    }
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(storeName, 'readwrite')
      const store = transaction.objectStore(storeName)

      const key = this.getReplaceableEventKey(pubkey, d)
      const getRequest = store.get(key)
      getRequest.onsuccess = () => {
        const oldValue = getRequest.result as TValue<Event> | undefined
        if (oldValue) {
          transaction.commit()
          return resolve(oldValue.value)
        }
        const putRequest = store.put(this.formatValue(key, null))
        putRequest.onsuccess = () => {
          transaction.commit()
          resolve(null)
        }

        putRequest.onerror = (event) => {
          transaction.commit()
          reject(event)
        }
      }

      getRequest.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async putReplaceableEvent(event: Event): Promise<Event> {
    const storeName = this.getStoreNameByKind(event.kind)
    if (!storeName) {
      return Promise.reject('store name not found')
    }
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(storeName, 'readwrite')
      const store = transaction.objectStore(storeName)

      const key = this.getReplaceableEventKeyFromEvent(event)
      const getRequest = store.get(key)
      getRequest.onsuccess = () => {
        const oldValue = getRequest.result as TValue<Event> | undefined
        if (oldValue?.value && compareEvents(oldValue.value, event) >= 0) {
          transaction.commit()
          return resolve(oldValue.value)
        }
        const putRequest = store.put(this.formatValue(key, event))
        putRequest.onsuccess = () => {
          transaction.commit()
          resolve(event)
        }

        putRequest.onerror = (event) => {
          transaction.commit()
          reject(event)
        }
      }

      getRequest.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getReplaceableEventByCoordinate(coordinate: string): Promise<Event | undefined | null> {
    const [kind, pubkey, ...rest] = coordinate.split(':')
    const d = rest.length > 0 ? rest.join(':') : undefined
    return this.getReplaceableEvent(pubkey, parseInt(kind), d)
  }

  async getReplaceableEvent(
    pubkey: string,
    kind: number,
    d?: string
  ): Promise<Event | undefined | null> {
    const storeName = this.getStoreNameByKind(kind)
    if (!storeName) {
      return undefined
    }
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(storeName, 'readonly')
      const store = transaction.objectStore(storeName)
      const key = this.getReplaceableEventKey(pubkey, d)
      const request = store.get(key)

      request.onsuccess = () => {
        transaction.commit()
        resolve((request.result as TValue<Event>)?.value)
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getManyReplaceableEvents(
    pubkeys: readonly string[],
    kind: number
  ): Promise<(Event | undefined | null)[]> {
    const storeName = this.getStoreNameByKind(kind)
    if (!storeName) {
      return Promise.reject('store name not found')
    }
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(storeName, 'readonly')
      const store = transaction.objectStore(storeName)
      const events: (Event | null)[] = new Array(pubkeys.length).fill(undefined)
      let count = 0
      pubkeys.forEach((pubkey, i) => {
        const request = store.get(this.getReplaceableEventKey(pubkey))

        request.onsuccess = () => {
          const event = (request.result as TValue<Event | null>)?.value
          if (event || event === null) {
            events[i] = event
          }

          if (++count === pubkeys.length) {
            transaction.commit()
            resolve(events)
          }
        }

        request.onerror = () => {
          if (++count === pubkeys.length) {
            transaction.commit()
            resolve(events)
          }
        }
      })
    })
  }

  async getDecryptedContent(key: string): Promise<string | null> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DECRYPTED_CONTENTS, 'readonly')
      const store = transaction.objectStore(StoreNames.DECRYPTED_CONTENTS)
      const request = store.get(key)

      request.onsuccess = () => {
        transaction.commit()
        resolve((request.result as TValue<string>)?.value)
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async putDecryptedContent(key: string, content: string): Promise<void> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DECRYPTED_CONTENTS, 'readwrite')
      const store = transaction.objectStore(StoreNames.DECRYPTED_CONTENTS)

      const putRequest = store.put(this.formatValue(key, content))
      putRequest.onsuccess = () => {
        transaction.commit()
        resolve()
      }

      putRequest.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async iterateProfileEvents(callback: (event: Event) => Promise<void>): Promise<void> {
    await this.initPromise
    if (!this.db) {
      return
    }

    return new Promise<void>((resolve, reject) => {
      const transaction = this.db!.transaction(StoreNames.PROFILE_EVENTS, 'readwrite')
      const store = transaction.objectStore(StoreNames.PROFILE_EVENTS)
      const request = store.openCursor()
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result
        if (cursor) {
          const value = (cursor.value as TValue<Event>).value
          if (value) {
            callback(value)
          }
          cursor.continue()
        } else {
          transaction.commit()
          resolve()
        }
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getNipCdCatalogs(): Promise<TNipCdCatalogRecord[]> {
    await this.initPromise
    const db = this.db
    if (!db) throw new Error('database not initialized')
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(StoreNames.NIP_CD_CATALOGS, 'readonly')
      const request = transaction.objectStore(StoreNames.NIP_CD_CATALOGS).getAll()
      request.onsuccess = () => resolve(request.result as TNipCdCatalogRecord[])
      request.onerror = () => reject(request.error)
    })
  }

  async putNipCdCatalog(catalog: TNipCdCatalogRecord): Promise<TNipCdCatalogRecord> {
    await this.initPromise
    const db = this.db
    if (!db) throw new Error('database not initialized')
    return new Promise((resolve, reject) => {
      const transaction = db.transaction(StoreNames.NIP_CD_CATALOGS, 'readwrite')
      const store = transaction.objectStore(StoreNames.NIP_CD_CATALOGS)
      let merged = catalog
      transaction.oncomplete = () => resolve(merged)
      transaction.onabort = () => reject(transaction.error)
      const latest = store.get(catalog.executor)
      latest.onsuccess = () => {
        const previous = latest.result as TNipCdCatalogRecord | undefined
        // Keep the newest full snapshot. Merging an older one would
        // resurrect definitions absent from the completed read.
        if (previous && !isPreferredNipCdCatalog(catalog, previous)) {
          merged = previous
          return
        }
        store.put(merged)
        const count = store.count()
        count.onsuccess = () => {
          if (count.result <= MAX_NIP_CD_CATALOGS) return
          let remaining = count.result - MAX_NIP_CD_CATALOGS
          const cursor = store.index('checkedAtIndex').openCursor()
          cursor.onsuccess = () => {
            const record = cursor.result
            if (!record || remaining <= 0) return
            record.delete()
            remaining--
            if (remaining) record.continue()
          }
        }
      }
    })
  }

  async putFollowingFavoriteRelays(pubkey: string, relays: [string, string[]][]): Promise<void> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.FOLLOWING_FAVORITE_RELAYS, 'readwrite')
      const store = transaction.objectStore(StoreNames.FOLLOWING_FAVORITE_RELAYS)

      const putRequest = store.put(this.formatValue(pubkey, relays))
      putRequest.onsuccess = () => {
        transaction.commit()
        resolve()
      }

      putRequest.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getFollowingFavoriteRelays(pubkey: string): Promise<[string, string[]][] | null> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.FOLLOWING_FAVORITE_RELAYS, 'readonly')
      const store = transaction.objectStore(StoreNames.FOLLOWING_FAVORITE_RELAYS)
      const request = store.get(pubkey)

      request.onsuccess = () => {
        transaction.commit()
        resolve((request.result as TValue<[string, string[]][]>)?.value)
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async putRelayInfo(relayInfo: TRelayInfo): Promise<void> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.RELAY_INFOS, 'readwrite')
      const store = transaction.objectStore(StoreNames.RELAY_INFOS)

      const putRequest = store.put(this.formatValue(relayInfo.url, relayInfo))
      putRequest.onsuccess = () => {
        transaction.commit()
        resolve()
      }

      putRequest.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getRelayInfo(url: string): Promise<TRelayInfo | null> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.RELAY_INFOS, 'readonly')
      const store = transaction.objectStore(StoreNames.RELAY_INFOS)
      const request = store.get(url)

      request.onsuccess = () => {
        transaction.commit()
        resolve((request.result as TValue<TRelayInfo>)?.value)
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async putEvents(items: { event: Event; relays: string[] }[]): Promise<void> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.EVENTS, 'readwrite')
      const store = transaction.objectStore(StoreNames.EVENTS)

      let completed = 0
      items.forEach((item) => {
        if (isReplaceableEvent(item.event.kind)) {
          return
        }
        const putRequest = store.put(item)
        putRequest.onsuccess = () => {
          completed++
          if (completed === items.length) {
            transaction.commit()
            resolve()
          }
        }

        putRequest.onerror = (event) => {
          transaction.commit()
          reject(event)
        }
      })
    })
  }

  async getEvents(
    filter: Filter | Filter[],
    limit = Array.isArray(filter) ? undefined : filter.limit
  ): Promise<{ event: Event; relays: string[] }[]> {
    const filters = Array.isArray(filter) ? filter : [filter]
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.EVENTS, 'readonly')
      const store = transaction.objectStore(StoreNames.EVENTS)
      const index = store.index('createdAtIndex')
      const request = index.openCursor(null, 'prev')

      const results: { event: Event; relays: string[] }[] = []
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result
        if (cursor && (!limit || results.length < limit)) {
          const item = cursor.value as { event: Event; relays: string[] }
          if (matchFilters(filters, item.event)) {
            results.push(item)
          }
          cursor.continue()
        } else {
          transaction.commit()
          resolve(results)
        }
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getEventById(id: string): Promise<{ event: Event; relays: string[] } | undefined> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.EVENTS, 'readonly')
      const store = transaction.objectStore(StoreNames.EVENTS)
      const request = store.get(id)

      request.onsuccess = () => {
        transaction.commit()
        resolve(request.result as { event: Event; relays: string[] } | undefined)
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getEventsByIds(ids: string[]): Promise<{ event: Event; relays: string[] }[]> {
    await this.initPromise
    if (ids.length === 0) return []

    return new Promise((resolve, reject) => {
      if (!this.db) {
        reject('database not initialized')
        return
      }

      const transaction = this.db.transaction(StoreNames.EVENTS, 'readonly')
      const store = transaction.objectStore(StoreNames.EVENTS)
      const results: ({ event: Event; relays: string[] } | undefined)[] = new Array(ids.length)
      let completed = 0

      ids.forEach((id, index) => {
        const request = store.get(id)
        request.onsuccess = () => {
          results[index] = request.result as { event: Event; relays: string[] } | undefined
          completed++
          if (completed === ids.length) {
            transaction.commit()
            resolve(results.filter((item): item is NonNullable<typeof item> => item !== undefined))
          }
        }
        request.onerror = (event) => {
          transaction.commit()
          reject(event)
        }
      })
    })
  }

  async putDmConversation(conversation: TDmConversation): Promise<void> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DM_CONVERSATIONS, 'readwrite')
      const store = transaction.objectStore(StoreNames.DM_CONVERSATIONS)

      const putRequest = store.put(conversation)
      putRequest.onsuccess = () => {
        transaction.commit()
        resolve()
      }

      putRequest.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getDmConversation(key: string): Promise<TDmConversation | null> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DM_CONVERSATIONS, 'readonly')
      const store = transaction.objectStore(StoreNames.DM_CONVERSATIONS)
      const request = store.get(key)

      request.onsuccess = () => {
        transaction.commit()
        resolve(request.result ?? null)
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getAllDmConversations(accountPubkey: string): Promise<TDmConversation[]> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DM_CONVERSATIONS, 'readonly')
      const store = transaction.objectStore(StoreNames.DM_CONVERSATIONS)
      const index = store.index('lastMessageAtIndex')
      const request = index.openCursor(null, 'prev')

      const results: TDmConversation[] = []
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result
        if (cursor) {
          const conversation = cursor.value as TDmConversation
          if (conversation.key.startsWith(accountPubkey + ':')) {
            results.push(conversation)
          }
          cursor.continue()
        } else {
          transaction.commit()
          resolve(results)
        }
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async hasDmMessages(): Promise<boolean> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DM_MESSAGES, 'readonly')
      const store = transaction.objectStore(StoreNames.DM_MESSAGES)
      const request = store.openCursor()

      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result
        transaction.commit()
        resolve(!!cursor)
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async putDmMessage(message: TDmMessage): Promise<void> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DM_MESSAGES, 'readwrite')
      const store = transaction.objectStore(StoreNames.DM_MESSAGES)

      // Drop legacy preview snapshots whenever a message is saved. Only the
      // reference is persisted; the preview reads the original message live.
      const putRequest = store.put({
        ...message,
        ...(message.replyTo ? { replyTo: { id: message.replyTo.id } } : {})
      })
      putRequest.onsuccess = () => {
        transaction.commit()
        resolve()
      }

      putRequest.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getDmMessages(
    participantsKey: string,
    options?: { limit?: number; before?: number; after?: number }
  ): Promise<TDmMessage[]> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DM_MESSAGES, 'readonly')
      const store = transaction.objectStore(StoreNames.DM_MESSAGES)
      const index = store.index('participantsCreatedAtIndex')

      const limit = options?.limit ?? 50
      const before = options?.before
      const after = options?.after
      const lowerBound = after !== undefined ? after : -Infinity
      const lowerOpen = after !== undefined
      const upperBound = before !== undefined ? before : Infinity
      const upperOpen = before !== undefined
      const range = IDBKeyRange.bound(
        [participantsKey, lowerBound],
        [participantsKey, upperBound],
        lowerOpen,
        upperOpen
      )
      const request = index.openCursor(range, 'prev')

      const results: TDmMessage[] = []

      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result
        if (cursor && results.length < limit) {
          results.push(cursor.value as TDmMessage)
          cursor.continue()
        } else {
          transaction.commit()
          results.reverse()
          resolve(results)
        }
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getLatestDmMessage(participantsKey: string): Promise<TDmMessage | null> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DM_MESSAGES, 'readonly')
      const store = transaction.objectStore(StoreNames.DM_MESSAGES)
      const index = store.index('participantsCreatedAtIndex')
      const range = IDBKeyRange.bound([participantsKey, -Infinity], [participantsKey, Infinity])
      const request = index.openCursor(range, 'prev')

      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result
        transaction.commit()
        resolve(cursor ? (cursor.value as TDmMessage) : null)
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getAllDmMessagesForAccount(accountPubkey: string): Promise<TDmMessage[]> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DM_MESSAGES, 'readonly')
      const store = transaction.objectStore(StoreNames.DM_MESSAGES)
      const request = store.openCursor()

      const results: TDmMessage[] = []
      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result
        if (cursor) {
          const message = cursor.value as TDmMessage
          if (message.participantsKey?.includes(accountPubkey)) {
            results.push(message)
          }
          cursor.continue()
        } else {
          transaction.commit()
          resolve(results)
        }
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getDmMessageById(id: string): Promise<TDmMessage | null> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DM_MESSAGES, 'readonly')
      const store = transaction.objectStore(StoreNames.DM_MESSAGES)
      const request = store.get(id)

      request.onsuccess = () => {
        transaction.commit()
        resolve(request.result ? (request.result as TDmMessage) : null)
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async deleteDmConversation(key: string): Promise<void> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DM_CONVERSATIONS, 'readwrite')
      const store = transaction.objectStore(StoreNames.DM_CONVERSATIONS)

      const deleteRequest = store.delete(key)
      deleteRequest.onsuccess = () => {
        transaction.commit()
        resolve()
      }

      deleteRequest.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async putFavoriteGif(record: TGifRecord): Promise<void> {
    return this.putGif(StoreNames.FAVORITE_GIFS, record)
  }

  async deleteFavoriteGif(id: string): Promise<void> {
    return this.deleteGif(StoreNames.FAVORITE_GIFS, id)
  }

  async getAllFavoriteGifs(): Promise<TGifRecord[]> {
    return this.getAllGifs(StoreNames.FAVORITE_GIFS)
  }

  async putRecentGif(record: TGifRecord, max: number): Promise<void> {
    await this.putGif(StoreNames.RECENT_GIFS, record)
    return this.trimRecentGifs(max)
  }

  async getAllRecentGifs(): Promise<TGifRecord[]> {
    return this.getAllGifs(StoreNames.RECENT_GIFS)
  }

  private putGif(storeName: string, record: TGifRecord): Promise<void> {
    return this.initPromise!.then(
      () =>
        new Promise((resolve, reject) => {
          if (!this.db) return reject('database not initialized')
          const transaction = this.db.transaction(storeName, 'readwrite')
          const store = transaction.objectStore(storeName)
          const putRequest = store.put(record)
          putRequest.onsuccess = () => {
            transaction.commit()
            resolve()
          }
          putRequest.onerror = (event) => {
            transaction.commit()
            reject(event)
          }
        })
    )
  }

  private deleteGif(storeName: string, id: string): Promise<void> {
    return this.initPromise!.then(
      () =>
        new Promise((resolve, reject) => {
          if (!this.db) return reject('database not initialized')
          const transaction = this.db.transaction(storeName, 'readwrite')
          const store = transaction.objectStore(storeName)
          const deleteRequest = store.delete(id)
          deleteRequest.onsuccess = () => {
            transaction.commit()
            resolve()
          }
          deleteRequest.onerror = (event) => {
            transaction.commit()
            reject(event)
          }
        })
    )
  }

  private getAllGifs(storeName: string): Promise<TGifRecord[]> {
    return this.initPromise!.then(
      () =>
        new Promise((resolve, reject) => {
          if (!this.db) return reject('database not initialized')
          const transaction = this.db.transaction(storeName, 'readonly')
          const store = transaction.objectStore(storeName)
          const index = store.index('addedAtIndex')
          const request = index.openCursor(null, 'prev')
          const results: TGifRecord[] = []
          request.onsuccess = (event) => {
            const cursor = (event.target as IDBRequest).result
            if (cursor) {
              results.push(cursor.value as TGifRecord)
              cursor.continue()
            } else {
              transaction.commit()
              resolve(results)
            }
          }
          request.onerror = (event) => {
            transaction.commit()
            reject(event)
          }
        })
    )
  }

  private trimRecentGifs(max: number): Promise<void> {
    return this.initPromise!.then(
      () =>
        new Promise((resolve, reject) => {
          if (!this.db) return reject('database not initialized')
          const transaction = this.db.transaction(StoreNames.RECENT_GIFS, 'readwrite')
          const store = transaction.objectStore(StoreNames.RECENT_GIFS)
          const index = store.index('addedAtIndex')
          // Cursor walks oldest → newest; delete entries until only `max` remain.
          const countRequest = store.count()
          countRequest.onsuccess = () => {
            const overflow = countRequest.result - max
            if (overflow <= 0) {
              transaction.commit()
              return resolve()
            }
            let removed = 0
            const cursorRequest = index.openCursor(null, 'next')
            cursorRequest.onsuccess = (event) => {
              const cursor = (event.target as IDBRequest).result
              if (cursor && removed < overflow) {
                cursor.delete()
                removed++
                cursor.continue()
              } else {
                transaction.commit()
                resolve()
              }
            }
            cursorRequest.onerror = (event) => {
              transaction.commit()
              reject(event)
            }
          }
          countRequest.onerror = (event) => {
            transaction.commit()
            reject(event)
          }
        })
    )
  }

  async putPostDraft(draft: TPostDraft): Promise<void> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.POST_DRAFTS, 'readwrite')
      const store = transaction.objectStore(StoreNames.POST_DRAFTS)
      const request = store.put(draft)
      request.onsuccess = () => {
        transaction.commit()
        resolve()
      }
      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async deletePostDraft(id: string): Promise<void> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.POST_DRAFTS, 'readwrite')
      const store = transaction.objectStore(StoreNames.POST_DRAFTS)
      const request = store.delete(id)
      request.onsuccess = () => {
        transaction.commit()
        resolve()
      }
      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async getRelayObservations(): Promise<RelayObservationRecord[]> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) return reject(new Error('database not initialized'))
      const transaction = this.db.transaction(StoreNames.RELAY_OBSERVATIONS, 'readonly')
      const request = transaction.objectStore(StoreNames.RELAY_OBSERVATIONS).getAll()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }

  async saveRelayObservations(deltas: RelayObservationRecord[], protectedUrls: string[]) {
    await this.initPromise
    return new Promise<void>((resolve, reject) => {
      if (!this.db) return reject(new Error('database not initialized'))
      const transaction = this.db.transaction(StoreNames.RELAY_OBSERVATIONS, 'readwrite')
      const store = transaction.objectStore(StoreNames.RELAY_OBSERVATIONS)
      // Merge inside the transaction: simultaneous tabs cannot overwrite each other's counts.
      for (const delta of deltas) {
        const request = store.get(delta.url)
        request.onsuccess = () => {
          const record: RelayObservationRecord = request.result ?? {
            url: delta.url,
            updatedAt: 0,
            days: []
          }
          mergeRelayObservationRecord(record, delta)
          store.put(record)
        }
      }
      const request = store.getAll()
      request.onsuccess = () => {
        // Enqueue pruning after all preceding get callbacks have enqueued their writes.
        const final = store.getAll()
        final.onsuccess = () => {
          const protectedSet = new Set(protectedUrls)
          const records = (final.result as RelayObservationRecord[])
            .filter((record) => !protectedSet.has(record.url))
            .sort((a, b) => b.updatedAt - a.updatedAt)
          const cutoff = Date.now() - 90 * 24 * 60 * 60 * 1000
          records.forEach((record, index) => {
            if (index >= 500 || record.updatedAt < cutoff) store.delete(record.url)
          })
        }
      }
      transaction.oncomplete = () => resolve()
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  }

  async getAllPostDrafts(): Promise<TPostDraft[]> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.POST_DRAFTS, 'readonly')
      const store = transaction.objectStore(StoreNames.POST_DRAFTS)
      const request = store.getAll()
      request.onsuccess = () => {
        transaction.commit()
        resolve((request.result ?? []) as TPostDraft[])
      }
      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  async deleteDmMessagesByParticipantsKey(participantsKey: string): Promise<void> {
    await this.initPromise
    return new Promise((resolve, reject) => {
      if (!this.db) {
        return reject('database not initialized')
      }
      const transaction = this.db.transaction(StoreNames.DM_MESSAGES, 'readwrite')
      const store = transaction.objectStore(StoreNames.DM_MESSAGES)
      const index = store.index('participantsCreatedAtIndex')
      const range = IDBKeyRange.bound([participantsKey, -Infinity], [participantsKey, Infinity])
      const request = index.openCursor(range)

      request.onsuccess = (event) => {
        const cursor = (event.target as IDBRequest).result
        if (cursor) {
          cursor.delete()
          cursor.continue()
        } else {
          transaction.commit()
          resolve()
        }
      }

      request.onerror = (event) => {
        transaction.commit()
        reject(event)
      }
    })
  }

  private getReplaceableEventKeyFromEvent(event: Event): string {
    if (
      [kinds.Metadata, kinds.Contacts].includes(event.kind) ||
      (event.kind >= 10000 && event.kind < 20000)
    ) {
      return this.getReplaceableEventKey(event.pubkey)
    }

    const [, d] = event.tags.find(tagNameEquals('d')) ?? []
    return this.getReplaceableEventKey(event.pubkey, d)
  }

  private getReplaceableEventKey(pubkey: string, d?: string): string {
    return d === undefined ? pubkey : `${pubkey}:${d}`
  }

  private getStoreNameByKind(kind: number): string | undefined {
    switch (kind) {
      case kinds.Metadata:
        return StoreNames.PROFILE_EVENTS
      case kinds.RelayList:
        return StoreNames.RELAY_LIST_EVENTS
      case kinds.Contacts:
        return StoreNames.FOLLOW_LIST_EVENTS
      case kinds.Mutelist:
        return StoreNames.MUTE_LIST_EVENTS
      case ExtendedKind.BLOSSOM_SERVER_LIST:
        return StoreNames.BLOSSOM_SERVER_LIST_EVENTS
      case kinds.Relaysets:
        return StoreNames.RELAY_SETS
      case ExtendedKind.FAVORITE_RELAYS:
        return StoreNames.FAVORITE_RELAYS
      case kinds.BookmarkList:
        return StoreNames.BOOKMARK_LIST_EVENTS
      case ExtendedKind.NIP_CD_INSTALLED_COMMANDS:
        return StoreNames.NIP_CD_INSTALLED_COMMANDS
      case kinds.UserEmojiList:
        return StoreNames.USER_EMOJI_LIST_EVENTS
      case kinds.Emojisets:
        return StoreNames.EMOJI_SET_EVENTS
      case kinds.Pinlist:
        return StoreNames.PIN_LIST_EVENTS
      case ExtendedKind.PINNED_USERS:
        return StoreNames.PINNED_USERS_EVENTS
      case ExtendedKind.ENCRYPTION_KEY_ANNOUNCEMENT:
        return StoreNames.ENCRYPTION_KEY_ANNOUNCEMENT_EVENTS
      case ExtendedKind.DM_RELAYS:
        return StoreNames.DM_RELAYS_EVENTS
      default:
        return undefined
    }
  }

  private formatValue<T>(key: string, value: T): TValue<T> {
    return {
      key,
      value,
      addedAt: Date.now()
    }
  }

  private async cleanUp() {
    await this.initPromise
    if (!this.db) {
      return
    }

    const stores = [
      {
        name: StoreNames.PROFILE_EVENTS,
        expirationTimestamp: Date.now() - 1000 * 60 * 60 * 24 * 30 // 30 day
      },
      {
        name: StoreNames.RELAY_LIST_EVENTS,
        expirationTimestamp: Date.now() - 1000 * 60 * 60 * 24 * 30 // 30 day
      },
      {
        name: StoreNames.FOLLOW_LIST_EVENTS,
        expirationTimestamp: Date.now() - 1000 * 60 * 60 * 24 * 30 // 30 day
      },
      {
        name: StoreNames.BLOSSOM_SERVER_LIST_EVENTS,
        expirationTimestamp: Date.now() - 1000 * 60 * 60 * 24 * 30 // 30 day
      },
      {
        name: StoreNames.RELAY_INFOS,
        expirationTimestamp: Date.now() - 1000 * 60 * 60 * 24 * 30 // 30 day
      },
      {
        name: StoreNames.PIN_LIST_EVENTS,
        expirationTimestamp: Date.now() - 1000 * 60 * 60 * 24 * 30 // 30 days
      },
      {
        name: StoreNames.USER_EMOJI_LIST_EVENTS,
        expirationTimestamp: Date.now() - 1000 * 60 * 60 * 24 * 7 // 7 days
      },
      {
        name: StoreNames.EMOJI_SET_EVENTS,
        expirationTimestamp: Date.now() - 1000 * 60 * 60 * 24 * 7 // 7 days
      }
    ]
    const transaction = this.db!.transaction(
      stores.map((store) => store.name),
      'readwrite'
    )
    await Promise.allSettled(
      stores.map(({ name, expirationTimestamp }) => {
        if (expirationTimestamp < 0) {
          return Promise.resolve()
        }
        return new Promise<void>((resolve, reject) => {
          const store = transaction.objectStore(name)
          const request = store.openCursor()
          request.onsuccess = (event) => {
            const cursor = (event.target as IDBRequest).result
            if (cursor) {
              const value: TValue = cursor.value
              if (value.addedAt < expirationTimestamp) {
                cursor.delete()
              }
              cursor.continue()
            } else {
              resolve()
            }
          }

          request.onerror = (event) => {
            reject(event)
          }
        })
      })
    )
  }

  private async cleanUpOldEvents() {
    await this.initPromise
    if (!this.db) {
      return
    }

    const transaction = this.db!.transaction(StoreNames.EVENTS, 'readwrite')
    const store = transaction.objectStore(StoreNames.EVENTS)
    const index = store.index('createdAtIndex')
    const request = index.openCursor(IDBKeyRange.upperBound(dayjs().subtract(5, 'days').unix()))

    request.onsuccess = (event) => {
      const cursor = (event.target as IDBRequest).result
      if (cursor) {
        cursor.delete()
        cursor.continue()
      } else {
        transaction.commit()
      }
    }

    request.onerror = (event) => {
      transaction.commit()
      console.error('Failed to clean up old events:', event)
    }
  }
}

const instance = IndexedDbService.getInstance()
export default instance
