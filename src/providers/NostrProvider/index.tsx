import { useAccountRelayList } from './useAccountRelayList'
import dialogService from '@/services/dialog.service'
import LoginDialog from '@/components/LoginDialog'
import PasswordInputDialog from '@/components/PasswordInputDialog'
import { ApplicationDataKey, ExtendedKind } from '@/constants'
import {
  createDeletionRequestDraftEvent,
  createSeenNotificationsAtDraftEvent
} from '@/lib/draft-event'
import {
  getLatestEvent,
  getReplaceableEventIdentifier,
  isProtectedEvent,
  minePow
} from '@/lib/event'
import { getProfileFromEvent, getRelayListFromEvent } from '@/lib/event-metadata'
import { formatPubkey, pubkeyToNpub } from '@/lib/pubkey'
import type { PublishAttempt } from '@/lib/publish-attempt'
import { getDefaultRelayUrls } from '@/lib/relay'
import { isSameAccount } from '@/lib/account'
import { SignerApprovalCancelledError } from '@/lib/signer-approval'
import { isAndroid } from '@/lib/platform'
import client from '@/services/client.service'
import customEmojiService from '@/services/custom-emoji.service'
import dmService from '@/services/dm.service'
import encryptionKeyService from '@/services/encryption-key.service'
import indexedDb from '@/services/indexed-db.service'
import storage from '@/services/local-storage.service'
import { setupNewAccount } from '@/services/new-account-setup'
import stuffStatsService from '@/services/stuff-stats.service'
import {
  ISigner,
  TAccount,
  TAccountPointer,
  TDraftEvent,
  TEncryptionKeypair,
  TProfile,
  TPublishOptions,
  TRelayList
} from '@/types'
import { hexToBytes } from '@noble/hashes/utils.js'
import dayjs from 'dayjs'
import { Event, kinds, VerifiedEvent } from 'nostr-tools'
import * as nip19 from 'nostr-tools/nip19'
import * as nip49 from 'nostr-tools/nip49'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useDeletedEvent } from '../DeletedEventProvider'
import { useUserPreferences } from '../UserPreferencesProvider'
import { BunkerSigner } from './bunker.signer'
import { Nip07Signer } from './nip-07.signer'
import { Nip55Signer } from './nip-55.signer'
import { NostrConnectionSigner } from './nostrConnection.signer'
import { NpubSigner } from './npub.signer'
import { NsecSigner } from './nsec.signer'

type TEventPublishOptions = TPublishOptions & {
  attempt?: PublishAttempt
}

type TNostrContext = {
  isInitialized: boolean
  pubkey: string | null
  profile: TProfile | null
  profileEvent: Event | null
  relayList: TRelayList | null
  followListEvent: Event | null
  muteListEvent: Event | null
  bookmarkListEvent: Event | null
  installedCommandsEvent: Event | null
  favoriteRelaysEvent: Event | null
  userEmojiListEvent: Event | null
  pinListEvent: Event | null
  pinnedUsersEvent: Event | null
  notificationsSeenAt: number
  account: TAccountPointer | null
  accounts: TAccountPointer[]
  nsec: string | null
  ncryptsec: string | null
  switchAccount: (account: TAccountPointer | null) => Promise<void>
  /**
   * Build a signer for the given account WITHOUT changing the active account.
   * Used to publish "as" another account temporarily. Returns null if the
   * account can't sign (e.g. npub read-only) or its identity can't be verified.
   */
  getSignerForAccount: (account: TAccount) => Promise<ISigner | null>
  /**
   * The active account's private key when it signs locally (nsec/ncryptsec),
   * already decrypted in memory; null for remote/read-only signers. Used by the
   * "Bind Google account" flow to register the existing key's shards.
   */
  getActivePrivkey: () => Uint8Array | null
  nsecLogin: (nsec: string, password?: string, needSetup?: boolean) => Promise<string>
  ncryptsecLogin: (ncryptsec: string) => Promise<string>
  nip07Login: () => Promise<string>
  nip55Login: () => Promise<string>
  bunkerLogin: (bunker: string, pomegranateCentral?: string, needSetup?: boolean) => Promise<string>
  nostrConnectionLogin: (clientSecretKey: Uint8Array, connectionString: string) => Promise<string>
  npubLogin(npub: string): Promise<string>
  removeAccount: (account: TAccountPointer) => void
  /**
   * Default publish the event to current relays, user's write relays and additional relays
   */
  publish: (draftEvent: TDraftEvent, options?: TEventPublishOptions) => Promise<Event>
  attemptDelete: (targetEvent: Event) => Promise<void>
  signHttpAuth: (url: string, method: string) => Promise<string>
  signEvent: (draftEvent: TDraftEvent) => Promise<VerifiedEvent>
  nip04Encrypt: (pubkey: string, plainText: string) => Promise<string>
  nip04Decrypt: (pubkey: string, cipherText: string) => Promise<string>
  nip44Encrypt: (pubkey: string, plainText: string) => Promise<string>
  nip44Decrypt: (pubkey: string, cipherText: string) => Promise<string>
  signer: ISigner | null
  hasEncryptionKey: () => boolean
  getEncryptionKeypair: () => TEncryptionKeypair | null
  ensureEncryptionKey: () => Promise<TEncryptionKeypair>
  startLogin: () => void
  checkLogin: <T>(cb?: () => T) => Promise<T | void>
  updateRelayListEvent: (relayListEvent: Event) => Promise<void>
  updateProfileEvent: (profileEvent: Event) => Promise<void>
  updateFollowListEvent: (followListEvent: Event) => Promise<void>
  updateMuteListEvent: (muteListEvent: Event, privateTags: string[][]) => Promise<void>
  updateBookmarkListEvent: (bookmarkListEvent: Event) => Promise<void>
  updateInstalledCommandsEvent: (event: Event) => Promise<void>
  updateFavoriteRelaysEvent: (favoriteRelaysEvent: Event) => Promise<void>
  updateUserEmojiListEvent: (userEmojiListEvent: Event) => Promise<void>
  updatePinListEvent: (pinListEvent: Event) => Promise<void>
  updatePinnedUsersEvent: (pinnedUsersEvent: Event, privateTags?: string[][]) => Promise<void>
  updateNotificationsSeenAt: (skipPublish?: boolean) => Promise<void>
}

const NostrContext = createContext<TNostrContext | undefined>(undefined)

const lastPublishedSeenNotificationsAtEventAtMap = new Map<string, number>()

export const useNostr = () => {
  const context = useContext(NostrContext)
  if (!context) {
    throw new Error('useNostr must be used within a NostrProvider')
  }
  return context
}

export function NostrProvider({ children }: { children: React.ReactNode }) {
  const { enableDm } = useUserPreferences()
  const { t } = useTranslation()
  const { addDeletedEvent } = useDeletedEvent()
  const [accounts, setAccounts] = useState<TAccountPointer[]>(
    storage.getAccounts().map((act) => ({ pubkey: act.pubkey, signerType: act.signerType }))
  )
  const [account, setAccount] = useState<TAccountPointer | null>(null)
  const currentAccount = useRef(account)
  currentAccount.current = account
  const [nsec, setNsec] = useState<string | null>(null)
  const [ncryptsec, setNcryptsec] = useState<string | null>(null)
  const [signer, setSignerState] = useState<ISigner | null>(null)
  const signerRef = useRef<ISigner | null>(null)
  const setSigner = (next: ISigner | null) => {
    const previous = signerRef.current
    if (previous !== next) {
      if (previous instanceof Nip07Signer) {
        previous.close()
      } else if (previous instanceof BunkerSigner || previous instanceof NostrConnectionSigner) {
        void previous.close().catch(console.error)
      }
    }
    signerRef.current = next
    setSignerState(next)
  }
  const loginAttempt = useRef(0)
  const cancelInitialization = useRef<(() => void) | null>(null)
  const [openLoginDialog, setOpenLoginDialog] = useState(false)
  const [profile, setProfile] = useState<TProfile | null>(null)
  const [profileEvent, setProfileEvent] = useState<Event | null>(null)
  const [relayList, setRelayList] = useAccountRelayList()
  const [followListEvent, setFollowListEvent] = useState<Event | null>(null)
  const [muteListEvent, setMuteListEvent] = useState<Event | null>(null)
  const [pinnedUsersEvent, setPinnedUsersEvent] = useState<Event | null>(null)
  const [bookmarkListEvent, setBookmarkListEvent] = useState<Event | null>(null)
  const [installedCommandsEvent, setInstalledCommandsEvent] = useState<Event | null>(null)
  const [favoriteRelaysEvent, setFavoriteRelaysEvent] = useState<Event | null>(null)
  const [userEmojiListEvent, setUserEmojiListEvent] = useState<Event | null>(null)
  const [pinListEvent, setPinListEvent] = useState<Event | null>(null)
  const [notificationsSeenAt, setNotificationsSeenAt] = useState(-1)
  const [isInitialized, setIsInitialized] = useState(false)
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false)
  const passwordPromiseRef = useRef<{
    resolve: (password: string) => void
    reject: () => void
  } | null>(null)

  useEffect(() => {
    let disposed = false
    const init = async () => {
      if (hasNostrLoginHash()) {
        return await loginByNostrLoginHash()
      }

      const accounts = storage.getAccounts()
      const act = storage.getCurrentAccount() ?? accounts[0] // auto login the first account
      if (!act) return

      await loginWithAccountPointer(act)
    }
    const pending = init()
    let cancel!: () => void
    const cancelled = new Promise<void>((resolve) => {
      cancel = resolve
    })
    cancelInitialization.current = cancel
    void Promise.race([pending, cancelled])
      .catch((error) => console.error('Account restore failed:', error))
      .finally(() => {
        if (cancelInitialization.current === cancel) cancelInitialization.current = null
        if (!disposed) setIsInitialized(true)
      })

    const handleHashChange = () => {
      if (hasNostrLoginHash()) {
        void loginByNostrLoginHash().catch((error) => console.error('Login failed:', error))
      }
    }

    window.addEventListener('hashchange', handleHashChange)

    return () => {
      disposed = true
      cancel()
      loginAttempt.current += 1
      passwordPromiseRef.current?.reject()
      passwordPromiseRef.current = null
      window.removeEventListener('hashchange', handleHashChange)
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const init = async () => {
      setRelayList(null)
      setProfile(null)
      setProfileEvent(null)
      setNsec(null)
      setFavoriteRelaysEvent(null)
      setFollowListEvent(null)
      setMuteListEvent(null)
      setBookmarkListEvent(null)
      setInstalledCommandsEvent(null)
      setPinListEvent(null)
      setPinnedUsersEvent(null)
      setNotificationsSeenAt(-1)
      if (!account) {
        return
      }
      const storedNsec = storage.getAccountNsec(account.pubkey)
      if (storedNsec) {
        setNsec(storedNsec)
      } else {
        setNsec(null)
      }
      const storedNcryptsec = storage.getAccountNcryptsec(account.pubkey)
      if (storedNcryptsec) {
        setNcryptsec(storedNcryptsec)
      } else {
        setNcryptsec(null)
      }

      const storedNotificationsSeenAt = storage.getLastReadNotificationTime(account.pubkey)

      const [
        storedRelayListEvent,
        storedProfileEvent,
        storedFollowListEvent,
        storedMuteListEvent,
        storedBookmarkListEvent,
        storedInstalledCommandsEvent,
        storedFavoriteRelaysEvent,
        storedUserEmojiListEvent,
        storedPinListEvent,
        storedPinnedUsersEvent
      ] = await Promise.all([
        indexedDb.getReplaceableEvent(account.pubkey, kinds.RelayList),
        indexedDb.getReplaceableEvent(account.pubkey, kinds.Metadata),
        indexedDb.getReplaceableEvent(account.pubkey, kinds.Contacts),
        indexedDb.getReplaceableEvent(account.pubkey, kinds.Mutelist),
        indexedDb.getReplaceableEvent(account.pubkey, kinds.BookmarkList),
        indexedDb.getReplaceableEvent(account.pubkey, ExtendedKind.NIP_CD_INSTALLED_COMMANDS),
        indexedDb.getReplaceableEvent(account.pubkey, ExtendedKind.FAVORITE_RELAYS),
        indexedDb.getReplaceableEvent(account.pubkey, kinds.UserEmojiList),
        indexedDb.getReplaceableEvent(account.pubkey, kinds.Pinlist),
        indexedDb.getReplaceableEvent(account.pubkey, ExtendedKind.PINNED_USERS)
      ])
      if (controller.signal.aborted) return
      if (storedRelayListEvent) {
        setRelayList(getRelayListFromEvent(storedRelayListEvent, storage.getFilterOutOnionRelays()))
      }
      if (storedProfileEvent) {
        setProfileEvent(storedProfileEvent)
        setProfile(getProfileFromEvent(storedProfileEvent))
      }
      if (storedFollowListEvent) {
        setFollowListEvent(storedFollowListEvent)
      }
      if (storedMuteListEvent) {
        setMuteListEvent(storedMuteListEvent)
      }
      if (storedBookmarkListEvent) {
        setBookmarkListEvent(storedBookmarkListEvent)
      }
      if (storedInstalledCommandsEvent) {
        setInstalledCommandsEvent(storedInstalledCommandsEvent)
      }
      if (storedFavoriteRelaysEvent) {
        setFavoriteRelaysEvent(storedFavoriteRelaysEvent)
      }
      if (storedUserEmojiListEvent) {
        setUserEmojiListEvent(storedUserEmojiListEvent)
      }
      if (storedPinListEvent) {
        setPinListEvent(storedPinListEvent)
      }
      if (storedPinnedUsersEvent) {
        setPinnedUsersEvent(storedPinnedUsersEvent)
      }

      const defaultRelays = getDefaultRelayUrls()
      const relayListEvents = await client.fetchEvents(defaultRelays, {
        kinds: [kinds.RelayList],
        authors: [account.pubkey]
      })
      const relayListEvent = getLatestEvent(relayListEvents) ?? storedRelayListEvent
      const relayList = getRelayListFromEvent(relayListEvent, storage.getFilterOutOnionRelays())
      if (relayListEvent) {
        client.updateRelayListCache(relayListEvent)
        await indexedDb.putReplaceableEvent(relayListEvent)
      }
      if (controller.signal.aborted) return
      setRelayList(relayList)

      const events = await client.fetchEvents(relayList.write.concat(defaultRelays).slice(0, 4), [
        {
          kinds: [
            kinds.Metadata,
            kinds.Contacts,
            kinds.Mutelist,
            kinds.BookmarkList,
            ExtendedKind.NIP_CD_INSTALLED_COMMANDS,
            ExtendedKind.FAVORITE_RELAYS,
            ExtendedKind.BLOSSOM_SERVER_LIST,
            kinds.UserEmojiList,
            kinds.Pinlist,
            ExtendedKind.PINNED_USERS
          ],
          authors: [account.pubkey]
        },
        {
          kinds: [kinds.Application],
          authors: [account.pubkey],
          '#d': [ApplicationDataKey.NOTIFICATIONS_SEEN_AT]
        }
      ])
      if (controller.signal.aborted) return
      const sortedEvents = events.sort((a, b) => b.created_at - a.created_at)
      const profileEvent = sortedEvents.find((e) => e.kind === kinds.Metadata)
      const followListEvent = sortedEvents.find((e) => e.kind === kinds.Contacts)
      const muteListEvent = sortedEvents.find((e) => e.kind === kinds.Mutelist)
      const bookmarkListEvent = sortedEvents.find((e) => e.kind === kinds.BookmarkList)
      const installedCommandsEvent = sortedEvents.find(
        (e) => e.kind === ExtendedKind.NIP_CD_INSTALLED_COMMANDS
      )
      const favoriteRelaysEvent = sortedEvents.find((e) => e.kind === ExtendedKind.FAVORITE_RELAYS)
      const blossomServerListEvent = sortedEvents.find(
        (e) => e.kind === ExtendedKind.BLOSSOM_SERVER_LIST
      )
      const userEmojiListEvent = sortedEvents.find((e) => e.kind === kinds.UserEmojiList)
      const notificationsSeenAtEvent = sortedEvents.find(
        (e) =>
          e.kind === kinds.Application &&
          getReplaceableEventIdentifier(e) === ApplicationDataKey.NOTIFICATIONS_SEEN_AT
      )
      const pinnedNotesEvent = sortedEvents.find((e) => e.kind === kinds.Pinlist)
      const pinnedUsersEvent = sortedEvents.find((e) => e.kind === ExtendedKind.PINNED_USERS)

      if (profileEvent) {
        const updatedProfileEvent = await indexedDb.putReplaceableEvent(profileEvent)
        if (updatedProfileEvent.id === profileEvent.id) {
          setProfileEvent(updatedProfileEvent)
          setProfile(getProfileFromEvent(updatedProfileEvent))
        }
      } else if (!storedProfileEvent) {
        setProfile({
          pubkey: account.pubkey,
          npub: pubkeyToNpub(account.pubkey) ?? '',
          username: formatPubkey(account.pubkey)
        })
      }
      if (followListEvent) {
        const updatedFollowListEvent = await indexedDb.putReplaceableEvent(followListEvent)
        if (updatedFollowListEvent.id === followListEvent.id) {
          setFollowListEvent(followListEvent)
        }
      }
      if (muteListEvent) {
        const updatedMuteListEvent = await indexedDb.putReplaceableEvent(muteListEvent)
        if (updatedMuteListEvent.id === muteListEvent.id) {
          setMuteListEvent(muteListEvent)
        }
      }
      if (bookmarkListEvent) {
        const updateBookmarkListEvent = await indexedDb.putReplaceableEvent(bookmarkListEvent)
        if (updateBookmarkListEvent.id === bookmarkListEvent.id) {
          setBookmarkListEvent(bookmarkListEvent)
        }
      }
      if (installedCommandsEvent) {
        const latest = await indexedDb
          .putReplaceableEvent(installedCommandsEvent)
          .catch(() => installedCommandsEvent)
        if (!controller.signal.aborted) setInstalledCommandsEvent(latest)
      }
      if (favoriteRelaysEvent) {
        const updatedFavoriteRelaysEvent = await indexedDb.putReplaceableEvent(favoriteRelaysEvent)
        if (updatedFavoriteRelaysEvent.id === favoriteRelaysEvent.id) {
          setFavoriteRelaysEvent(updatedFavoriteRelaysEvent)
        }
      }
      if (blossomServerListEvent) {
        await client.updateBlossomServerListEventCache(blossomServerListEvent)
      }
      if (userEmojiListEvent) {
        const updatedUserEmojiListEvent = await indexedDb.putReplaceableEvent(userEmojiListEvent)
        if (updatedUserEmojiListEvent.id === userEmojiListEvent.id) {
          setUserEmojiListEvent(updatedUserEmojiListEvent)
        }
      }
      if (pinnedNotesEvent) {
        const updatedPinnedNotesEvent = await indexedDb.putReplaceableEvent(pinnedNotesEvent)
        if (updatedPinnedNotesEvent.id === pinnedNotesEvent.id) {
          setPinListEvent(updatedPinnedNotesEvent)
        }
      }
      if (pinnedUsersEvent) {
        const updatedPinnedUsersEvent = await indexedDb.putReplaceableEvent(pinnedUsersEvent)
        if (updatedPinnedUsersEvent.id === pinnedUsersEvent.id) {
          setPinnedUsersEvent(updatedPinnedUsersEvent)
        }
      }

      const notificationsSeenAt = Math.max(
        notificationsSeenAtEvent?.created_at ?? 0,
        storedNotificationsSeenAt
      )
      setNotificationsSeenAt(notificationsSeenAt)
      storage.setLastReadNotificationTime(account.pubkey, notificationsSeenAt)

      client.initUserIndexFromFollowings(account.pubkey, controller.signal)
    }
    init()
    return () => {
      controller.abort()
    }
  }, [account])

  useEffect(() => {
    if (!account) return

    const initInteractions = async () => {
      const pubkey = account.pubkey
      const relayList = await client.fetchRelayList(pubkey)
      const events = await client.fetchEvents(relayList.write.slice(0, 4), [
        {
          authors: [pubkey],
          kinds: [kinds.Reaction, kinds.Repost],
          limit: 100
        },
        {
          '#P': [pubkey],
          kinds: [kinds.Zap],
          limit: 100
        }
      ])
      stuffStatsService.updateStuffStatsByEvents(events)
    }
    initInteractions()
  }, [account])

  useEffect(() => {
    return () => {
      dmService.destroy()
    }
  }, [account])

  useEffect(() => {
    if (!enableDm || !account) return

    const initDm = async () => {
      const encryptionKeypair = encryptionKeyService.getEncryptionKeypair(account.pubkey)
      if (!encryptionKeypair) return

      try {
        await dmService.init(account.pubkey, encryptionKeypair)
      } catch (error) {
        console.error('Failed to initialize DM service:', error)
      }
    }
    initDm()

    return () => {
      // Keep mounted DM page listeners intact so re-enabling the feature can
      // resume cleanly; account changes are handled by the lifecycle effect above.
      dmService.pause()
    }
  }, [account, enableDm])

  useEffect(() => {
    if (signer) {
      client.signer = signer
    } else {
      client.signer = undefined
    }
  }, [signer])

  useEffect(() => {
    if (account) {
      client.pubkey = account.pubkey
    } else {
      client.pubkey = undefined
    }
  }, [account])

  useEffect(() => {
    customEmojiService.init(userEmojiListEvent)
  }, [userEmojiListEvent])

  const requestPassword = (): Promise<string> => {
    return new Promise((resolve, reject) => {
      passwordPromiseRef.current = { resolve, reject }
      setPasswordDialogOpen(true)
    })
  }

  const handlePasswordConfirm = (password: string) => {
    passwordPromiseRef.current?.resolve(password)
    passwordPromiseRef.current = null
    setPasswordDialogOpen(false)
  }

  const handlePasswordCancel = () => {
    passwordPromiseRef.current?.reject()
    passwordPromiseRef.current = null
    setPasswordDialogOpen(false)
  }

  const hasNostrLoginHash = () => {
    return window.location.hash && window.location.hash.startsWith('#nostr-login')
  }

  const loginByNostrLoginHash = async () => {
    const credential = window.location.hash.replace('#nostr-login=', '')
    const urlWithoutHash = window.location.href.split('#')[0]
    history.replaceState(null, '', urlWithoutHash)

    if (credential.startsWith('bunker://')) {
      return await bunkerLogin(credential)
    } else if (credential.startsWith('ncryptsec')) {
      return await ncryptsecLogin(credential)
    } else if (credential.startsWith('nsec')) {
      return await nsecLogin(credential)
    }
  }

  const beginLogin = () => {
    cancelInitialization.current?.()
    cancelInitialization.current = null
    loginAttempt.current += 1
    passwordPromiseRef.current?.reject()
    passwordPromiseRef.current = null
    setPasswordDialogOpen(false)
    return loginAttempt.current
  }

  // Authentication belongs to each login path. Committing an authenticated
  // session is synchronous, so no newer logout/switch can interleave with it.
  const login = (signer: ISigner, act: TAccount, attempt: number) => {
    if (attempt !== loginAttempt.current) {
      if (signer instanceof BunkerSigner || signer instanceof NostrConnectionSigner) {
        void signer.close().catch(console.error)
      }
      throw new Error('Login cancelled')
    }
    const newAccounts = storage.addAccount(act)
    setAccounts(newAccounts)
    storage.switchAccount(act)
    currentAccount.current = { pubkey: act.pubkey, signerType: act.signerType }
    setAccount(currentAccount.current)
    setSigner(signer)
    return act.pubkey
  }

  const removeAccount = (act: TAccountPointer) => {
    beginLogin()
    const newAccounts = storage.removeAccount(act)
    setAccounts(newAccounts)
    if (isSameAccount(currentAccount.current, act)) {
      currentAccount.current = null
      setAccount(null)
      setSigner(null)
    }
  }

  const getActivePrivkey = () => {
    return signer instanceof NsecSigner ? signer.getPrivkey() : null
  }

  const switchAccount = async (act: TAccountPointer | null) => {
    const attempt = beginLogin()
    if (!act) {
      currentAccount.current = null
      storage.switchAccount(null)
      setAccount(null)
      setSigner(null)
      return
    }
    try {
      await loginWithAccountPointer(act, attempt)
    } catch (error) {
      if (attempt === loginAttempt.current) {
        toast.error(t('Login failed') + ': ' + (error as Error).message)
      }
    }
  }

  const nsecLogin = async (nsecOrHex: string, password?: string, needSetup?: boolean) => {
    const attempt = beginLogin()
    const nsecSigner = new NsecSigner()
    let privkey: Uint8Array
    if (nsecOrHex.startsWith('nsec')) {
      const { type, data } = nip19.decode(nsecOrHex)
      if (type !== 'nsec') {
        throw new Error('invalid nsec or hex')
      }
      privkey = data
    } else if (/^[0-9a-fA-F]{64}$/.test(nsecOrHex)) {
      privkey = hexToBytes(nsecOrHex)
    } else {
      throw new Error('invalid nsec or hex')
    }
    const pubkey = nsecSigner.login(privkey)
    const newAccount: TAccount = password
      ? { pubkey, signerType: 'ncryptsec', ncryptsec: nip49.encrypt(privkey, password) }
      : { pubkey, signerType: 'nsec', nsec: nip19.nsecEncode(privkey) }
    if (needSetup) await setupNewUser(nsecSigner)
    return login(nsecSigner, newAccount, attempt)
  }

  const ncryptsecLogin = async (ncryptsec: string) => {
    const attempt = beginLogin()
    const password = await requestPassword()
    const privkey = nip49.decrypt(ncryptsec, password)
    const browserNsecSigner = new NsecSigner()
    const pubkey = browserNsecSigner.login(privkey)
    return login(browserNsecSigner, { pubkey, signerType: 'ncryptsec', ncryptsec }, attempt)
  }

  const npubLogin = async (npub: string) => {
    const attempt = beginLogin()
    const npubSigner = new NpubSigner()
    const pubkey = npubSigner.login(npub)
    return login(npubSigner, { pubkey, signerType: 'npub', npub }, attempt)
  }

  const nip55Login = async () => {
    const attempt = beginLogin()
    const signer = await Nip55Signer.login()
    const pubkey = await signer.getPublicKey()
    return login(
      signer,
      {
        pubkey,
        signerType: 'nip-55',
        signerPackageName: signer.packageName
      },
      attempt
    )
  }

  const nip07Login = async () => {
    const attempt = beginLogin()
    try {
      const nip07Signer = new Nip07Signer()
      await nip07Signer.init()
      const pubkey = await nip07Signer.getPublicKey()
      if (!pubkey) {
        throw new Error('You did not allow to access your pubkey')
      }
      return login(nip07Signer, { pubkey, signerType: 'nip-07' }, attempt)
    } catch (err) {
      if (attempt === loginAttempt.current) {
        toast.error(t('Login failed') + ': ' + (err as Error).message)
      }
      throw err
    }
  }

  // `pomegranateCentral` is set for accounts created via "Login with Google";
  // persisting it marks the account as a pomegranate account.
  const bunkerLogin = async (bunker: string, pomegranateCentral?: string, needSetup = false) => {
    const attempt = beginLogin()
    const bunkerSigner = new BunkerSigner()
    const pubkey = await bunkerSigner.login(bunker)
    if (!pubkey) {
      throw new Error('Invalid bunker')
    }
    const bunkerUrl = new URL(bunker)
    bunkerUrl.searchParams.delete('secret')
    if (needSetup) await setupNewUser(bunkerSigner)
    return login(
      bunkerSigner,
      {
        pubkey,
        signerType: 'bunker',
        bunker: bunkerUrl.toString(),
        bunkerClientSecretKey: bunkerSigner.getClientSecretKey(),
        ...(pomegranateCentral ? { pomegranateCentral } : {})
      },
      attempt
    )
  }

  const nostrConnectionLogin = async (clientSecretKey: Uint8Array, connectionString: string) => {
    const attempt = beginLogin()
    const bunkerSigner = new NostrConnectionSigner(clientSecretKey, connectionString)
    const loginResult = await bunkerSigner.login()
    if (!loginResult.pubkey) {
      throw new Error('Invalid bunker')
    }
    const bunkerUrl = new URL(loginResult.bunkerString!)
    bunkerUrl.searchParams.delete('secret')
    return login(
      bunkerSigner,
      {
        pubkey: loginResult.pubkey,
        signerType: 'bunker',
        bunker: bunkerUrl.toString(),
        bunkerClientSecretKey: bunkerSigner.getClientSecretKey()
      },
      attempt
    )
  }

  const loginWithAccountPointer = async (
    act: TAccountPointer,
    attempt = beginLogin()
  ): Promise<string | null> => {
    let account = storage.findAccount(act)
    if (!account) {
      return null
    }
    if (account.signerType === 'nsec' || account.signerType === 'browser-nsec') {
      if (account.nsec) {
        const browserNsecSigner = new NsecSigner()
        if (browserNsecSigner.login(account.nsec) !== account.pubkey) {
          throw new Error('Signer public key does not match account')
        }
        // Migrate to nsec
        if (account.signerType === 'browser-nsec') {
          account = { ...account, signerType: 'nsec' }
        }
        return login(browserNsecSigner, account, attempt)
      }
    } else if (account.signerType === 'ncryptsec') {
      if (account.ncryptsec) {
        try {
          const password = await requestPassword()
          const privkey = nip49.decrypt(account.ncryptsec, password)
          const browserNsecSigner = new NsecSigner()
          if (browserNsecSigner.login(privkey) !== account.pubkey) {
            throw new Error('Signer public key does not match account')
          }
          return login(browserNsecSigner, account, attempt)
        } catch {
          return null
        }
      }
    } else if (account.signerType === 'nip-07') {
      const nip07Signer = new Nip07Signer()
      await nip07Signer.init()
      if ((await nip07Signer.getPublicKey()) !== account.pubkey) {
        throw new Error('Signer public key does not match account')
      }
      return login(nip07Signer, account, attempt)
    } else if (account.signerType === 'bunker') {
      if (account.bunker && account.bunkerClientSecretKey) {
        const bunkerSigner = new BunkerSigner(account.bunkerClientSecretKey)
        await bunkerSigner.restore(account.bunker, account.pubkey)
        return login(bunkerSigner, account, attempt)
      }
    } else if (account.signerType === 'nip-55') {
      if (isAndroid() && account.signerPackageName) {
        return login(new Nip55Signer(account.pubkey, account.signerPackageName), account, attempt)
      }
    } else if (account.signerType === 'npub' && account.npub) {
      const npubSigner = new NpubSigner()
      const pubkey = npubSigner.login(account.npub)
      if (!pubkey) {
        return null
      }
      if (pubkey !== account.pubkey) {
        const previous = account
        const result = login(npubSigner, { ...account, pubkey }, attempt)
        setAccounts(storage.removeAccount(previous))
        return result
      }
      return login(npubSigner, account, attempt)
    }
    // Missing credentials can be caused by a transient safeStorage or IPC
    // failure. Automatic login must never turn that into destructive logout.
    return null
  }

  // Construct a signer instance for an account without touching global state or
  // storage (no migrations, no account removal). npub accounts are read-only and
  // return null.
  const buildSignerForAccount = async (account: TAccount): Promise<ISigner | null> => {
    if (account.signerType === 'nsec' || account.signerType === 'browser-nsec') {
      if (account.nsec) {
        const nsecSigner = new NsecSigner()
        nsecSigner.login(account.nsec)
        return nsecSigner
      }
    } else if (account.signerType === 'ncryptsec') {
      if (account.ncryptsec) {
        const password = await requestPassword()
        const privkey = nip49.decrypt(account.ncryptsec, password)
        const nsecSigner = new NsecSigner()
        nsecSigner.login(privkey)
        return nsecSigner
      }
    } else if (account.signerType === 'nip-55') {
      if (isAndroid() && account.signerPackageName) {
        return new Nip55Signer(account.pubkey, account.signerPackageName)
      }
    } else if (account.signerType === 'nip-07') {
      const nip07Signer = new Nip07Signer()
      await nip07Signer.init()
      return nip07Signer
    } else if (account.signerType === 'bunker') {
      if (account.bunker && account.bunkerClientSecretKey) {
        const bunkerSigner = new BunkerSigner(account.bunkerClientSecretKey)
        await bunkerSigner.restore(account.bunker, account.pubkey)
        return bunkerSigner
      }
    }
    return null
  }

  const getSignerForAccount = async (act: TAccount): Promise<ISigner | null> => {
    // Reuse the active signer when it already matches the requested account.
    if (signer && isSameAccount(account, act)) {
      return signer
    }
    // Stored accounts usually arrive as pointers. A temporary account may carry
    // its own credentials and deliberately never be added to account storage.
    const sourceAccount = storage.findAccount(act) ?? act
    try {
      const newSigner = await buildSignerForAccount(sourceAccount)
      if (!newSigner) {
        return null
      }
      // Guard against the signer resolving to a different identity (e.g. a NIP-07
      // extension currently set to another account) — never sign with the wrong key.
      const signerPubkey = await newSigner.getPublicKey()
      if (signerPubkey !== act.pubkey) {
        return null
      }
      return newSigner
    } catch {
      return null
    }
  }

  const setupNewUser = async (signer: ISigner) => {
    try {
      const results = await setupNewAccount(signer)
      const failures = results.filter((result) => result.status === 'rejected')
      if (failures.length) {
        console.warn('Some new account defaults could not be initialized:', failures)
      }
    } catch (error) {
      console.warn('Failed to initialize new account lists:', error)
    }
  }

  const signEvent = async (draftEvent: TDraftEvent, signal?: AbortSignal) => {
    if (signer !== signerRef.current) throw new SignerApprovalCancelledError()
    const event = await signer?.signEvent(draftEvent, signal)
    if (!event) {
      throw new Error('sign event failed')
    }
    return event as VerifiedEvent
  }

  const publishSignedEvent = async (
    event: Event,
    options: TPublishOptions = {},
    beforeBroadcast?: () => void
  ) => {
    const relays = await client.determineTargetRelays(event, options)
    beforeBroadcast?.()
    await client.publishEvent(relays, event)
    return event
  }

  const publish = async (
    draftEvent: TDraftEvent,
    { minPow = 0, attempt, ...options }: TEventPublishOptions = {}
  ) => {
    if (!account || !signer || account.signerType === 'npub') {
      throw new Error('You need to login first')
    }

    const checkAttempt = () => {
      attempt?.signal.throwIfAborted()
      if (signer !== signerRef.current) throw new SignerApprovalCancelledError()
    }
    checkAttempt()
    const draft = JSON.parse(JSON.stringify(draftEvent)) as TDraftEvent
    let event: VerifiedEvent
    if (minPow > 0) {
      attempt?.setDifficulty(minPow)
      const unsignedEvent = await minePow(
        { ...draft, pubkey: account.pubkey },
        minPow,
        attempt?.signal
      )
      checkAttempt()
      attempt?.setDifficulty()
      event = await signEvent(unsignedEvent, attempt?.signal)
    } else {
      event = await signEvent(draft, attempt?.signal)
    }

    checkAttempt()
    if (event.kind !== kinds.Application && event.pubkey !== account.pubkey) {
      const eventAuthor = await client.fetchProfile(event.pubkey)
      const result = await dialogService.confirm(
        t(
          'You are about to publish an event signed by [{{eventAuthorName}}]. You are currently logged in as [{{currentUsername}}]. Are you sure?',
          { eventAuthorName: eventAuthor?.username, currentUsername: profile?.username }
        )
      )
      if (!result || currentAccount.current?.pubkey !== account.pubkey) {
        throw new Error(t('Cancelled'))
      }
    }

    checkAttempt()
    return publishSignedEvent(event, options, () => {
      checkAttempt()
      attempt?.beginBroadcast()
    })
  }

  const attemptDelete = async (targetEvent: Event) => {
    if (!signer) {
      throw new Error(t('You need to login first'))
    }
    if (account?.pubkey !== targetEvent.pubkey) {
      throw new Error(t('You can only delete your own notes'))
    }

    const deletionRequest = await signEvent(createDeletionRequestDraftEvent(targetEvent))

    const seenOn = client.getSeenEventRelayUrls(targetEvent.id)
    const relays = await client.determineTargetRelays(targetEvent, {
      specifiedRelayUrls: isProtectedEvent(targetEvent) ? seenOn : undefined,
      additionalRelayUrls: seenOn
    })

    await client.publishEvent(relays, deletionRequest)

    addDeletedEvent(targetEvent)
    toast.success(t('Deletion request sent to {{count}} relays', { count: relays.length }))
  }

  const signHttpAuth = async (url: string, method: string, content = '') => {
    const event = await signEvent({
      content,
      kind: kinds.HTTPAuth,
      created_at: dayjs().unix(),
      tags: [
        ['u', url],
        ['method', method]
      ]
    })
    return 'Nostr ' + btoa(JSON.stringify(event))
  }

  const nip04Encrypt = async (pubkey: string, plainText: string) => {
    return signer?.nip04Encrypt(pubkey, plainText) ?? ''
  }

  const nip04Decrypt = async (pubkey: string, cipherText: string) => {
    return signer?.nip04Decrypt(pubkey, cipherText) ?? ''
  }

  const nip44Encrypt = async (pubkey: string, plainText: string) => {
    return signer?.nip44Encrypt(pubkey, plainText) ?? ''
  }

  const nip44Decrypt = async (pubkey: string, cipherText: string) => {
    return signer?.nip44Decrypt(pubkey, cipherText) ?? ''
  }

  const hasEncryptionKey = () => {
    if (!account) return false
    return encryptionKeyService.hasEncryptionKey(account.pubkey)
  }

  const getEncryptionKeypair = (): TEncryptionKeypair | null => {
    if (!account) return null
    return encryptionKeyService.getEncryptionKeypair(account.pubkey)
  }

  const ensureEncryptionKey = async (): Promise<TEncryptionKeypair> => {
    if (!account || !signer) {
      throw new Error('Not logged in')
    }
    return encryptionKeyService.initializeEncryption(signer, account.pubkey)
  }

  const checkLogin = async <T,>(cb?: () => T): Promise<T | void> => {
    if (signer) {
      return cb && cb()
    }
    return setOpenLoginDialog(true)
  }

  const updateRelayListEvent = async (relayListEvent: Event) => {
    const newRelayList = await client.updateRelayListCache(relayListEvent)
    setRelayList(getRelayListFromEvent(newRelayList, storage.getFilterOutOnionRelays()))
  }

  const updateProfileEvent = async (profileEvent: Event) => {
    const newProfileEvent = await indexedDb.putReplaceableEvent(profileEvent)
    setProfileEvent(newProfileEvent)
    setProfile(getProfileFromEvent(newProfileEvent))
  }

  const updateFollowListEvent = async (followListEvent: Event) => {
    const newFollowListEvent = await indexedDb.putReplaceableEvent(followListEvent)
    if (newFollowListEvent.id !== followListEvent.id) return

    setFollowListEvent(newFollowListEvent)
    await client.updateFollowListCache(newFollowListEvent)
  }

  const updateMuteListEvent = async (muteListEvent: Event, privateTags: string[][]) => {
    const newMuteListEvent = await indexedDb.putReplaceableEvent(muteListEvent)
    if (newMuteListEvent.id !== muteListEvent.id) return

    await indexedDb.putDecryptedContent(muteListEvent.id, JSON.stringify(privateTags))
    setMuteListEvent(muteListEvent)
  }

  const updateBookmarkListEvent = async (bookmarkListEvent: Event) => {
    const newBookmarkListEvent = await indexedDb.putReplaceableEvent(bookmarkListEvent)
    if (newBookmarkListEvent.id !== bookmarkListEvent.id) return

    setBookmarkListEvent(newBookmarkListEvent)
  }

  const updateFavoriteRelaysEvent = async (favoriteRelaysEvent: Event) => {
    const newFavoriteRelaysEvent = await indexedDb.putReplaceableEvent(favoriteRelaysEvent)
    if (newFavoriteRelaysEvent.id !== favoriteRelaysEvent.id) return

    setFavoriteRelaysEvent(newFavoriteRelaysEvent)
  }

  const updateInstalledCommandsEvent = async (event: Event) => {
    const latest = await indexedDb.putReplaceableEvent(event).catch(() => event)
    if (currentAccount.current?.pubkey === latest.pubkey) setInstalledCommandsEvent(latest)
  }

  const updateUserEmojiListEvent = async (userEmojiListEvent: Event) => {
    const newUserEmojiListEvent = await indexedDb.putReplaceableEvent(userEmojiListEvent)
    if (newUserEmojiListEvent.id !== userEmojiListEvent.id) return

    setUserEmojiListEvent(newUserEmojiListEvent)
  }

  const updatePinListEvent = async (pinListEvent: Event) => {
    const newPinListEvent = await indexedDb.putReplaceableEvent(pinListEvent)
    if (newPinListEvent.id !== pinListEvent.id) return

    setPinListEvent(newPinListEvent)
  }

  const updatePinnedUsersEvent = async (pinnedUsersEvent: Event, privateTags?: string[][]) => {
    const newPinnedUsersEvent = await indexedDb.putReplaceableEvent(pinnedUsersEvent)
    if (newPinnedUsersEvent.id !== pinnedUsersEvent.id) return

    if (privateTags) {
      await indexedDb.putDecryptedContent(pinnedUsersEvent.id, JSON.stringify(privateTags))
    }
    setPinnedUsersEvent(newPinnedUsersEvent)
  }

  const updateNotificationsSeenAt = async (skipPublish = false) => {
    if (!account) return

    const now = dayjs().unix()
    storage.setLastReadNotificationTime(account.pubkey, now)
    setNotificationsSeenAt(now)

    // Prevent too frequent requests for signing seen notifications events
    const lastPublishedSeenNotificationsAtEventAt =
      lastPublishedSeenNotificationsAtEventAtMap.get(account.pubkey) ?? -1
    if (
      !skipPublish &&
      !storage.getDisableNotificationSync() &&
      (lastPublishedSeenNotificationsAtEventAt < 0 ||
        now - lastPublishedSeenNotificationsAtEventAt > 10 * 60) // 10 minutes
    ) {
      lastPublishedSeenNotificationsAtEventAtMap.set(account.pubkey, now)
      await publish(createSeenNotificationsAtDraftEvent()).catch(() => {
        // ignore
      })
    }
  }

  return (
    <NostrContext.Provider
      value={{
        isInitialized,
        pubkey: account?.pubkey ?? null,
        profile,
        profileEvent,
        relayList,
        followListEvent,
        muteListEvent,
        bookmarkListEvent,
        installedCommandsEvent,
        favoriteRelaysEvent,
        userEmojiListEvent,
        pinListEvent,
        pinnedUsersEvent,
        notificationsSeenAt,
        account,
        accounts,
        nsec,
        ncryptsec,
        switchAccount,
        getSignerForAccount,
        getActivePrivkey,
        nsecLogin,
        ncryptsecLogin,
        nip07Login,
        nip55Login,
        bunkerLogin,
        nostrConnectionLogin,
        npubLogin,
        removeAccount,
        publish,
        attemptDelete,
        signHttpAuth,
        nip04Encrypt,
        nip04Decrypt,
        nip44Encrypt,
        nip44Decrypt,
        signer,
        hasEncryptionKey,
        getEncryptionKeypair,
        ensureEncryptionKey,
        startLogin: () => setOpenLoginDialog(true),
        checkLogin,
        signEvent,
        updateRelayListEvent,
        updateProfileEvent,
        updateFollowListEvent,
        updateMuteListEvent,
        updateBookmarkListEvent,
        updateInstalledCommandsEvent,
        updateFavoriteRelaysEvent,
        updateUserEmojiListEvent,
        updatePinListEvent,
        updatePinnedUsersEvent,
        updateNotificationsSeenAt
      }}
    >
      {children}
      <LoginDialog open={openLoginDialog} setOpen={setOpenLoginDialog} />
      <PasswordInputDialog
        open={passwordDialogOpen}
        title={t('Enter Password')}
        description={t('Enter the password to decrypt your ncryptsec')}
        onConfirm={handlePasswordConfirm}
        onCancel={handlePasswordCancel}
      />
    </NostrContext.Provider>
  )
}
