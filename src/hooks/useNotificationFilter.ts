import { isDirectNotification, notificationFilter } from '@/lib/notification'
import { useContentPolicy } from '@/providers/ContentPolicyProvider'
import { useMuteList } from '@/providers/MuteListProvider'
import { useNostr } from '@/providers/NostrProvider'
import { useUserTrust } from '@/providers/UserTrustProvider'
import client from '@/services/client.service'
import lightning from '@/services/lightning.service'
import type { NostrEvent } from 'nostr-tools'
import { useCallback } from 'react'
import { useMutedNoteNotifications } from './useMutedNoteNotifications'

function fetchNotificationTarget(id: string) {
  return client.fetchEvent(id).catch(() => undefined)
}

export function useIsDirectNotification() {
  const { pubkey } = useNostr()
  return useCallback(
    (event: NostrEvent) =>
      pubkey
        ? isDirectNotification(event, pubkey, fetchNotificationTarget)
        : Promise.resolve(false),
    [pubkey]
  )
}

export function useNotificationFilter({
  hideIndirect,
  minTrustScore
}: {
  hideIndirect: boolean
  minTrustScore: number
}) {
  const { pubkey } = useNostr()
  const { mutePubkeySet } = useMuteList()
  const { mutedNoteKeys } = useMutedNoteNotifications()
  const { meetsMinTrustScore } = useUserTrust()
  const { hideContentMentioningMutedUsers } = useContentPolicy()

  return useCallback(
    (event: NostrEvent) =>
      notificationFilter(event, {
        pubkey,
        mutePubkeySet,
        mutedNoteKeys,
        hideIndirect,
        fetchTarget: fetchNotificationTarget,
        hideContentMentioningMutedUsers,
        validateZapReceipt: (receipt) => lightning.validateZapReceipt(receipt),
        meetsMinTrustScore: async (target: string) => {
          if (minTrustScore === 0) return true
          return meetsMinTrustScore(target, minTrustScore)
        }
      }),
    [
      pubkey,
      mutePubkeySet,
      mutedNoteKeys,
      hideIndirect,
      hideContentMentioningMutedUsers,
      minTrustScore,
      meetsMinTrustScore
    ]
  )
}
