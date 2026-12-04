import { BLOSSOM_URI_TOKEN } from './lib/blossom-uri'
import { kinds } from 'nostr-tools'
import {
  TFeedTabConfig,
  type TNotificationFilter,
  TNotificationTabConfig,
  TRelaySet
} from './types'

export const JUMBLE_API_BASE_URL = 'https://api.jumble.social'

export const JUMBLE_BLOSSOM_SERVER = 'https://blossom.jumble.social/'

export const RECOMMENDED_BLOSSOM_SERVERS = [
  JUMBLE_BLOSSOM_SERVER,
  'https://blossom.band/',
  'https://blossom.primal.net/',
  'https://nostr.media/'
]

export const StorageKey = {
  VERSION: 'version',
  THEME_SETTING: 'themeSetting',
  RELAY_SETS: 'relaySets',
  ACCOUNTS: 'accounts',
  CURRENT_ACCOUNT: 'currentAccount',
  ADD_CLIENT_TAG: 'addClientTag',
  DEFAULT_MIN_POW: 'defaultMinPow',
  NOTIFICATION_TYPE: 'notificationType',
  NOTIFICATION_TABS: 'notificationTabs',
  NOTIFICATION_TABS_VERSION: 'notificationTabsVersion',
  DEFAULT_ZAP_SATS: 'defaultZapSats',
  DEFAULT_ZAP_COMMENT: 'defaultZapComment',
  QUICK_ZAP: 'quickZap',
  LAST_READ_NOTIFICATION_TIME_MAP: 'lastReadNotificationTimeMap',
  MUTED_NOTE_NOTIFICATIONS: 'mutedNoteNotifications',
  ACCOUNT_FEED_INFO_MAP: 'accountFeedInfoMap',
  AUTOPLAY: 'autoplay',
  VIDEO_LOOP: 'videoLoop',
  TRANSLATION_SERVICE_CONFIG_MAP: 'translationServiceConfigMap',
  MEDIA_UPLOAD_SERVICE_CONFIG_MAP: 'mediaUploadServiceConfigMap',
  DISMISSED_TOO_MANY_RELAYS_ALERT: 'dismissedTooManyRelaysAlert',
  SHOW_KINDS: 'showKinds',
  SHOW_KINDS_VERSION: 'showKindsVersion',
  SHOW_KINDS_MAP: 'showKindsMap',
  FEED_TABS: 'feedTabs',
  HIDE_CONTENT_MENTIONING_MUTED_USERS: 'hideContentMentioningMutedUsers',
  NOTIFICATION_LIST_STYLE: 'notificationListStyle',
  MEDIA_AUTO_LOAD_POLICY: 'mediaAutoLoadPolicy',
  SHOW_LINK_PREVIEWS: 'showLinkPreviews',
  PROFILE_PICTURE_AUTO_LOAD_POLICY: 'profilePictureAutoLoadPolicy',
  SHOWN_CREATE_WALLET_GUIDE_TOAST_PUBKEYS: 'shownCreateWalletGuideToastPubkeys',
  SIDEBAR_COLLAPSE: 'sidebarCollapse',
  PRIMARY_COLOR: 'primaryColor',
  ENABLE_SINGLE_COLUMN_LAYOUT: 'enableSingleColumnLayout',
  SHOW_FEED_TOPICS: 'showFeedTopics',
  SHOW_FEED_POPULAR_NOTES: 'showFeedPopularNotes',
  ENABLE_DM: 'enableDm',
  USE_NIP22_REPLIES: 'useNip22Replies',
  FAVICON_URL_TEMPLATE: 'faviconUrlTemplate',
  FILTER_OUT_ONION_RELAYS: 'filterOutOnionRelays',
  ALLOW_INSECURE_CONNECTION: 'allowInsecureConnection',
  BLOSSOM_CACHE_SERVER_URL: 'blossomCacheServerUrl',
  BLOSSOM_CACHE_SERVER_ENABLED: 'blossomCacheServerEnabled',
  QUICK_REACTION: 'quickReaction',
  QUICK_REACTION_EMOJI: 'quickReactionEmoji',
  NSFW_DISPLAY_POLICY: 'nsfwDisplayPolicy',
  DEFAULT_RELAY_URLS: 'defaultRelayUrls',
  MUTED_WORDS: 'mutedWords',
  // Recheck accounts marked by the earlier migration, which could finish with no local words loaded.
  MUTED_WORDS_MIGRATED_PUBKEYS: 'mutedWordsMigratedPubkeysV2',
  MIN_TRUST_SCORE: 'minTrustScore',
  MIN_TRUST_SCORE_MAP: 'minTrustScoreMap',
  SEARCH_RELAY_URLS: 'searchRelayUrls',
  SEARCH_HISTORY: 'searchHistory',
  HIDE_INDIRECT_NOTIFICATIONS: 'hideIndirectNotifications',
  ENCRYPTION_KEY_PRIVKEY_MAP: 'encryptionKeyPrivkeyMap',
  RETIRED_ENCRYPTION_KEY_PRIVKEY_MAP: 'retiredEncryptionKeyPrivkeyMap',
  CLIENT_KEY_PRIVKEY_MAP: 'clientKeyPrivkeyMap',
  LAST_READ_DM_TIME_MAP: 'lastReadDmTimeMap',
  DM_LAST_SYNCED_AT_MAP: 'dmLastSyncedAtMap',
  DM_BACKWARD_CURSOR_MAP: 'dmBackwardCursorMap',
  PROCESSED_SYNC_REQUEST_IDS: 'processedSyncRequestIds',
  DISABLE_NOTIFICATION_SYNC: 'disableNotificationSync',
  SYSTEM_NOTIFICATIONS_ENABLED: 'systemNotificationsEnabled',
  SYSTEM_GENERAL_NOTIFICATIONS_ENABLED: 'systemGeneralNotificationsEnabled',
  SYSTEM_DM_NOTIFICATIONS_ENABLED: 'systemDmNotificationsEnabled',
  SYSTEM_NOTIFICATIONS_PROMPTED: 'systemNotificationsPrompted',
  LONG_FORM_DRAFT_MAP: 'longFormDraftMap',
  DISMISSED_DESKTOP_APP_TIP: 'dismissedDesktopAppTip',
  DISMISSED_PSSTPSST_PROMOTION: 'dismissedPsstPsstPromotion',
  NOTE_LIST_MODE: 'noteListMode', // deprecated
  ENABLE_LIVE_FEED: 'enableLiveFeed', // deprecated
  HIDE_UNTRUSTED_NOTES: 'hideUntrustedNotes', // deprecated
  HIDE_UNTRUSTED_INTERACTIONS: 'hideUntrustedInteractions', // deprecated
  HIDE_UNTRUSTED_NOTIFICATIONS: 'hideUntrustedNotifications', // deprecated
  DEFAULT_SHOW_NSFW: 'defaultShowNsfw', // deprecated
  PINNED_PUBKEYS: 'pinnedPubkeys', // deprecated
  MEDIA_UPLOAD_SERVICE: 'mediaUploadService', // deprecated
  HIDE_UNTRUSTED_EVENTS: 'hideUntrustedEvents', // deprecated
  ACCOUNT_RELAY_LIST_EVENT_MAP: 'accountRelayListEventMap', // deprecated
  ACCOUNT_FOLLOW_LIST_EVENT_MAP: 'accountFollowListEventMap', // deprecated
  ACCOUNT_MUTE_LIST_EVENT_MAP: 'accountMuteListEventMap', // deprecated
  ACCOUNT_MUTE_DECRYPTED_TAGS_MAP: 'accountMuteDecryptedTagsMap', // deprecated
  ACCOUNT_PROFILE_EVENT_MAP: 'accountProfileEventMap', // deprecated
  ACTIVE_RELAY_SET_ID: 'activeRelaySetId', // deprecated
  FEED_TYPE: 'feedType' // deprecated
}

export const DEFAULT_NOTIFICATION_FILTERS: TNotificationFilter[] = [
  'mentions',
  'replies',
  'likes',
  'quotes',
  'reposts',
  'zaps',
  'highlights',
  'pollResponses'
]

export const DEFAULT_NOTIFICATION_TABS: TNotificationTabConfig[] = [
  { id: 'all', builtin: 'all', label: 'All', filters: DEFAULT_NOTIFICATION_FILTERS },
  {
    id: 'mentions',
    builtin: 'mentions',
    label: 'Mentions',
    filters: ['mentions', 'replies', 'quotes', 'highlights']
  },
  {
    id: 'reactions',
    builtin: 'reactions',
    label: 'Reactions',
    filters: ['likes', 'reposts', 'pollResponses']
  },
  { id: 'zaps', builtin: 'zaps', label: 'Zaps', filters: ['zaps'] }
]

export const ApplicationDataKey = {
  NOTIFICATIONS_SEEN_AT: 'seen_notifications_at'
}

export const BIG_RELAY_URLS = [
  'wss://nos.lol/',
  'wss://relay.primal.net/',
  'wss://offchain.pub/',
  'wss://relay.ditto.pub/'
]

export const SEARCHABLE_RELAY_URLS = ['wss://search.nos.today/']

export const TRENDING_NOTES_RELAY_URLS = ['wss://trending.relays.land/']

export const GROUP_METADATA_EVENT_KIND = 39000

export const ExtendedKind = {
  GROUP_MESSAGE: 9,
  EXTERNAL_CONTENT_REACTION: 17,
  SEAL: 13,
  RUMOR_CHAT: 14,
  RUMOR_FILE: 15,
  PICTURE: 20,
  VIDEO: 21,
  SHORT_VIDEO: 22,
  GIFT_WRAP: 1059,
  POLL: 1068,
  POLL_RESPONSE: 1018,
  COMMENT: 1111,
  VOICE: 1222,
  VOICE_COMMENT: 1244,
  GIT_PATCH: 1617,
  GIT_PULL_REQUEST: 1618,
  GIT_PULL_REQUEST_UPDATE: 1619,
  GIT_ISSUE: 1621,
  GIT_STATUS_OPEN: 1630,
  GIT_STATUS_APPLIED: 1631,
  GIT_STATUS_CLOSED: 1632,
  GIT_STATUS_DRAFT: 1633,
  CLIENT_KEY_ANNOUNCEMENT: 4454,
  KEY_TRANSFER: 4455,
  PINNED_USERS: 10010,
  FAVORITE_RELAYS: 10012,
  GIT_GRASP_LIST: 10317,
  ENCRYPTION_KEY_ANNOUNCEMENT: 10044,
  DM_RELAYS: 10050,
  BLOSSOM_SERVER_LIST: 10063,
  NIP_CD_INSTALLED_COMMANDS: 10992,
  FOLLOW_PACK: 39089,
  RELAY_REVIEW: 31987,
  NIP_CD_COMMAND: 31992,
  GIT_REPOSITORY: 30617,
  GIT_REPOSITORY_STATE: 30618,
  GROUP_METADATA: 39000,
  ADDRESSABLE_NORMAL_VIDEO: 34235,
  ADDRESSABLE_SHORT_VIDEO: 34236
}

export const NIP_34_KINDS = [
  ExtendedKind.GIT_PATCH,
  ExtendedKind.GIT_PULL_REQUEST,
  ExtendedKind.GIT_PULL_REQUEST_UPDATE,
  ExtendedKind.GIT_ISSUE,
  ExtendedKind.GIT_STATUS_OPEN,
  ExtendedKind.GIT_STATUS_APPLIED,
  ExtendedKind.GIT_STATUS_CLOSED,
  ExtendedKind.GIT_STATUS_DRAFT,
  ExtendedKind.GIT_GRASP_LIST,
  ExtendedKind.GIT_REPOSITORY,
  ExtendedKind.GIT_REPOSITORY_STATE
]

export const ALLOWED_FILTER_KINDS = [
  kinds.ShortTextNote,
  kinds.Repost,
  kinds.GenericRepost,
  ExtendedKind.PICTURE,
  ExtendedKind.VIDEO,
  ExtendedKind.SHORT_VIDEO,
  ExtendedKind.POLL,
  ExtendedKind.COMMENT,
  ExtendedKind.VOICE,
  ExtendedKind.VOICE_COMMENT,
  kinds.Highlights,
  kinds.LongFormArticle,
  ExtendedKind.ADDRESSABLE_NORMAL_VIDEO,
  ExtendedKind.ADDRESSABLE_SHORT_VIDEO
]

export const SUPPORTED_KINDS = [
  ...ALLOWED_FILTER_KINDS,
  ...NIP_34_KINDS,
  ExtendedKind.GROUP_MESSAGE,
  ExtendedKind.RELAY_REVIEW,
  ExtendedKind.FAVORITE_RELAYS,
  kinds.Emojisets,
  ExtendedKind.FOLLOW_PACK,
  kinds.Reaction,
  kinds.Zap,
  ExtendedKind.EXTERNAL_CONTENT_REACTION,
  kinds.CommunityDefinition,
  kinds.LiveEvent,
  ExtendedKind.GROUP_METADATA,
  ExtendedKind.NIP_CD_COMMAND
]

export const DEFAULT_FEED_TABS: TFeedTabConfig[] = [
  { id: 'posts', builtin: 'posts', label: 'Notes', hideReplies: true },
  { id: 'postsAndReplies', builtin: 'postsAndReplies', label: 'Replies' },
  { id: '24h', builtin: '24h', label: '24h Pulse' },
  {
    id: 'articles',
    builtin: 'articles',
    label: 'Articles',
    kinds: [kinds.LongFormArticle]
  }
]

const HTTP_URL_REGEX =
  /https?:\/\/[\w\p{L}\p{N}\p{M}&.\-/?=#@%+_:!~*()$,;'|[\]^]+[^\s.,;:'"(\]}!?，。；："'！？】）]/giu
export const URL_REGEX = new RegExp(`${HTTP_URL_REGEX.source}|${BLOSSOM_URI_TOKEN.source}`, 'giu')
export const WS_URL_REGEX =
  /wss?:\/\/[\w\p{L}\p{N}\p{M}&.\-/?=#@%+_:!~*()$,;'|[\]^]+[^\s.,;:'"(\]}!?，。；："'！？】）]/giu
export const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/
export const EMOJI_SHORT_CODE_REGEX = /:[a-zA-Z0-9_-]+:/g
export const EMBEDDED_EVENT_REGEX = /nostr:(note1[a-z0-9]{58}|nevent1[a-z0-9]+|naddr1[a-z0-9]+)/g
export const EMBEDDED_MENTION_REGEX = /nostr:(npub1[a-z0-9]{58}|nprofile1[a-z0-9]+)/g
export const HASHTAG_REGEX = /#[\p{L}\p{N}\p{M}_]+/gu
export const LN_INVOICE_REGEX = /(ln(?:bc|tb|bcrt))([0-9]+[munp]?)?1([02-9ac-hj-np-z]+)/g
export const EMOJI_REGEX =
  /[\u{1F600}-\u{1F64F}]|[\u{1F300}-\u{1F5FF}]|[\u{1F680}-\u{1F6FF}]|[\u{1F1E0}-\u{1F1FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]|[\u{1F900}-\u{1F9FF}]|[\u{1FA70}-\u{1FAFF}]|[\u{1F004}]|[\u{1F0CF}]|[\u{1F18E}]|[\u{3030}]|[\u{2B50}]|[\u{2B55}]|[\u{2934}-\u{2935}]|[\u{2B05}-\u{2B07}]|[\u{2B1B}-\u{2B1C}]|[\u{3297}]|[\u{3299}]|[\u{303D}]|[\u{00A9}]|[\u{00AE}]|[\u{2122}]|[\u{23E9}-\u{23EF}]|[\u{23F0}]|[\u{23F3}]|[\u{FE00}-\u{FE0F}]|[\u{200D}]/gu
export const YOUTUBE_URL_REGEX =
  /https?:\/\/(?:(?:www|m)\.)?(?:youtube\.com\/(?:watch\?[^#\s]*|embed\/[\w-]+|shorts\/[\w-]+|live\/[\w-]+)|youtu\.be\/[\w-]+)(?:\?[^#\s]*)?(?:#[^\s]*)?/i
export const X_URL_REGEX =
  /https?:\/\/(?:www\.)?(twitter\.com|x\.com)\/(?:#!\/)?(\w+)\/status(?:es)?\/(\d+)(?:[?#].*)?/i

export const JUMBLE_PUBKEY = 'f4eb8e62add1340b9cadcd9861e669b2e907cea534e0f7f3ac974c11c758a51a'
export const CODY_PUBKEY = '8125b911ed0e94dbe3008a0be48cfe5cd0c0b05923cfff917ae7e87da8400883'

export const NIP_96_SERVICE = [
  'https://mockingyou.com',
  'https://nostpic.com',
  'https://nostr.build', // default
  'https://nostrcheck.me',
  'https://nostrmedia.com',
  'https://files.sovbit.host'
]
export const DEFAULT_NIP_96_SERVICE = 'https://nostr.build'

export const DEFAULT_NOSTRCONNECT_RELAY = [
  'wss://bucket.coracle.social/',
  'wss://relay.primal.net/',
  'wss://relay.ditto.pub/'
]

export const DEFAULT_DM_RELAYS = [
  'wss://nip17.com/',
  'wss://nos.lol/',
  'wss://relay.primal.net/',
  'wss://offchain.pub/'
]

export const DM_TIME_RANDOMIZATION_SECONDS = 2 * 24 * 60 * 60 // 2 days in seconds

// When the encryption key is rotated, the old key is kept around so messages
// still encrypted to it (by contacts who haven't learned the new key yet) can
// be decrypted. Old keys are pruned once they exceed this age or this count.
export const ENCRYPTION_KEY_RETENTION_MS = 90 * 24 * 60 * 60 * 1000 // 90 days
export const MAX_RETIRED_ENCRYPTION_KEYS = 10

// Key-sync request ids are only remembered long enough to avoid duplicate
// prompts while relays replay recent sync-request events.
export const PROCESSED_SYNC_REQUEST_ID_RETENTION_MS = 10 * 60 * 1000

export const DEFAULT_FAVICON_URL_TEMPLATE = 'https://{hostname}/favicon.ico'

export const DEFAULT_BLOSSOM_CACHE_SERVER_URL = 'http://127.0.0.1:24242'

export const POLL_TYPE = {
  MULTIPLE_CHOICE: 'multiplechoice',
  SINGLE_CHOICE: 'singlechoice'
} as const

export const NOTIFICATION_LIST_STYLE = {
  COMPACT: 'compact',
  DETAILED: 'detailed'
} as const

export const MEDIA_AUTO_LOAD_POLICY = {
  ALWAYS: 'always',
  WIFI_ONLY: 'wifi-only',
  NEVER: 'never'
} as const

export const PROFILE_PICTURE_AUTO_LOAD_POLICY = {
  ALWAYS: 'always',
  NEVER: 'never'
} as const

export const NSFW_DISPLAY_POLICY = {
  HIDE: 'hide',
  HIDE_CONTENT: 'hide_content',
  SHOW: 'show'
} as const

export const MAX_PINNED_NOTES = 10

export const PRIMARY_COLORS = {
  DEFAULT: {
    name: 'Default',
    light: {
      primary: '259 43% 56%',
      'primary-hover': '259 43% 65%',
      'primary-foreground': '0 0% 98%',
      ring: '259 43% 56%'
    },
    dark: {
      primary: '259 43% 56%',
      'primary-hover': '259 43% 65%',
      'primary-foreground': '240 5.9% 10%',
      ring: '259 43% 56%'
    }
  },
  RED: {
    name: 'Red',
    light: {
      primary: '0 65% 55%',
      'primary-hover': '0 65% 65%',
      'primary-foreground': '0 0% 98%',
      ring: '0 65% 55%'
    },
    dark: {
      primary: '0 65% 55%',
      'primary-hover': '0 65% 65%',
      'primary-foreground': '240 5.9% 10%',
      ring: '0 65% 55%'
    }
  },
  ORANGE: {
    name: 'Orange',
    light: {
      primary: '30 100% 50%',
      'primary-hover': '30 100% 60%',
      'primary-foreground': '0 0% 98%',
      ring: '30 100% 50%'
    },
    dark: {
      primary: '30 100% 50%',
      'primary-hover': '30 100% 60%',
      'primary-foreground': '240 5.9% 10%',
      ring: '30 100% 50%'
    }
  },
  AMBER: {
    name: 'Amber',
    light: {
      primary: '42 100% 50%',
      'primary-hover': '42 100% 60%',
      'primary-foreground': '0 0% 98%',
      ring: '42 100% 50%'
    },
    dark: {
      primary: '42 100% 50%',
      'primary-hover': '42 100% 60%',
      'primary-foreground': '240 5.9% 10%',
      ring: '42 100% 50%'
    }
  },
  YELLOW: {
    name: 'Yellow',
    light: {
      primary: '54 100% 50%',
      'primary-hover': '54 100% 60%',
      'primary-foreground': '0 0% 10%',
      ring: '54 100% 50%'
    },
    dark: {
      primary: '54 100% 50%',
      'primary-hover': '54 100% 60%',
      'primary-foreground': '240 5.9% 10%',
      ring: '54 100% 50%'
    }
  },
  LIME: {
    name: 'Lime',
    light: {
      primary: '90 60% 50%',
      'primary-hover': '90 60% 60%',
      'primary-foreground': '0 0% 98%',
      ring: '90 60% 50%'
    },
    dark: {
      primary: '90 60% 50%',
      'primary-hover': '90 60% 60%',
      'primary-foreground': '240 5.9% 10%',
      ring: '90 60% 50%'
    }
  },
  GREEN: {
    name: 'Green',
    light: {
      primary: '140 60% 40%',
      'primary-hover': '140 60% 50%',
      'primary-foreground': '0 0% 98%',
      ring: '140 60% 40%'
    },
    dark: {
      primary: '140 60% 40%',
      'primary-hover': '140 60% 50%',
      'primary-foreground': '240 5.9% 10%',
      ring: '140 60% 40%'
    }
  },
  EMERALD: {
    name: 'Emerald',
    light: {
      primary: '160 70% 40%',
      'primary-hover': '160 70% 50%',
      'primary-foreground': '0 0% 98%',
      ring: '160 70% 40%'
    },
    dark: {
      primary: '160 70% 40%',
      'primary-hover': '160 70% 50%',
      'primary-foreground': '240 5.9% 10%',
      ring: '160 70% 40%'
    }
  },
  TEAL: {
    name: 'Teal',
    light: {
      primary: '180 70% 40%',
      'primary-hover': '180 70% 50%',
      'primary-foreground': '0 0% 98%',
      ring: '180 70% 40%'
    },
    dark: {
      primary: '180 70% 40%',
      'primary-hover': '180 70% 50%',
      'primary-foreground': '240 5.9% 10%',
      ring: '180 70% 40%'
    }
  },
  CYAN: {
    name: 'Cyan',
    light: {
      primary: '200 70% 40%',
      'primary-hover': '200 70% 50%',
      'primary-foreground': '0 0% 98%',
      ring: '200 70% 40%'
    },
    dark: {
      primary: '200 70% 40%',
      'primary-hover': '200 70% 50%',
      'primary-foreground': '240 5.9% 10%',
      ring: '200 70% 40%'
    }
  },
  SKY: {
    name: 'Sky',
    light: {
      primary: '210 70% 50%',
      'primary-hover': '210 70% 60%',
      'primary-foreground': '0 0% 98%',
      ring: '210 70% 50%'
    },
    dark: {
      primary: '210 70% 50%',
      'primary-hover': '210 70% 60%',
      'primary-foreground': '240 5.9% 10%',
      ring: '210 70% 50%'
    }
  },
  BLUE: {
    name: 'Blue',
    light: {
      primary: '220 80% 50%',
      'primary-hover': '220 80% 60%',
      'primary-foreground': '0 0% 98%',
      ring: '220 80% 50%'
    },
    dark: {
      primary: '220 80% 50%',
      'primary-hover': '220 80% 60%',
      'primary-foreground': '240 5.9% 10%',
      ring: '220 80% 50%'
    }
  },
  INDIGO: {
    name: 'Indigo',
    light: {
      primary: '230 80% 50%',
      'primary-hover': '230 80% 60%',
      'primary-foreground': '0 0% 98%',
      ring: '230 80% 50%'
    },
    dark: {
      primary: '230 80% 50%',
      'primary-hover': '230 80% 60%',
      'primary-foreground': '240 5.9% 10%',
      ring: '230 80% 50%'
    }
  },
  VIOLET: {
    name: 'Violet',
    light: {
      primary: '250 80% 50%',
      'primary-hover': '250 80% 60%',
      'primary-foreground': '0 0% 98%',
      ring: '250 80% 50%'
    },
    dark: {
      primary: '250 80% 50%',
      'primary-hover': '250 80% 60%',
      'primary-foreground': '240 5.9% 10%',
      ring: '250 80% 50%'
    }
  },
  PURPLE: {
    name: 'Purple',
    light: {
      primary: '280 80% 50%',
      'primary-hover': '280 80% 60%',
      'primary-foreground': '0 0% 98%',
      ring: '280 80% 50%'
    },
    dark: {
      primary: '280 80% 50%',
      'primary-hover': '280 80% 60%',
      'primary-foreground': '240 5.9% 10%',
      ring: '280 80% 50%'
    }
  },
  FUCHSIA: {
    name: 'Fuchsia',
    light: {
      primary: '310 80% 50%',
      'primary-hover': '310 80% 60%',
      'primary-foreground': '0 0% 98%',
      ring: '310 80% 50%'
    },
    dark: {
      primary: '310 80% 50%',
      'primary-hover': '310 80% 60%',
      'primary-foreground': '240 5.9% 10%',
      ring: '310 80% 50%'
    }
  },
  PINK: {
    name: 'Pink',
    light: {
      primary: '330 80% 60%',
      'primary-hover': '330 80% 70%',
      'primary-foreground': '0 0% 10%',
      ring: '330 80% 60%'
    },
    dark: {
      primary: '330 80% 60%',
      'primary-hover': '330 80% 70%',
      'primary-foreground': '240 5.9% 10%',
      ring: '330 80% 60%'
    }
  },
  ROSE: {
    name: 'Rose',
    light: {
      primary: '350 80% 60%',
      'primary-hover': '350 80% 70%',
      'primary-foreground': '0 0% 10%',
      ring: '350 80% 60%'
    },
    dark: {
      primary: '350 80% 60%',
      'primary-hover': '350 80% 70%',
      'primary-foreground': '240 5.9% 10%',
      ring: '350 80% 60%'
    }
  }
} as const
export type TPrimaryColor = keyof typeof PRIMARY_COLORS

export const LONG_PRESS_THRESHOLD = 400

export const SPAMMER_PERCENTILE_THRESHOLD = 60

export const SPECIAL_TRUST_SCORE_FILTER_ID = {
  DEFAULT: 'default',
  INTERACTIONS: 'interactions',
  NOTIFICATIONS: 'notifications',
  SEARCH: 'search',
  HASHTAG: 'hashtag',
  NAK: 'nak',
  TRENDING: 'trending',
  DM: 'dm'
}

export const SPECIAL_FEED_ID = {
  ...SPECIAL_TRUST_SCORE_FILTER_ID,
  FOLLOWING: 'following',
  PINNED: 'pinned'
}

export const COMMUNITY_RELAY_SETS = import.meta.env.VITE_COMMUNITY_RELAY_SETS as TRelaySet[]
export const COMMUNITY_RELAYS = import.meta.env.VITE_COMMUNITY_RELAYS as string[]

export const IS_COMMUNITY_MODE = COMMUNITY_RELAY_SETS.length > 0 || COMMUNITY_RELAYS.length > 0

// Link preview metadata service. Override via VITE_LINK_PREVIEW_SERVER.
export const LINK_PREVIEW_SERVER =
  (import.meta.env.VITE_LINK_PREVIEW_SERVER as string | undefined) ?? 'https://scout.jumble.social'

// Pomegranate (threshold-key-shard NIP-46 remote signer) — "Login with Google".
export const POMEGRANATE_ENABLED = true
export const POMEGRANATE_CENTRAL_URL = 'https://auth.njump.me/'
export const POMEGRANATE_OPERATOR_URLS = [
  'https://po.jumble.social/',
  'https://po.coracle.social/',
  'https://po.njump.me/',
  'https://po.f7z.io/',
  'https://po.yakihonne.com/',
  'https://po.oslim.dev/'
]
