import NormalFeed from '@/components/NormalFeed'
import { checkAlgoRelay } from '@/lib/relay'
import { useFeed } from '@/providers/FeedProvider'
import relayInfoService from '@/services/relay-info.service'
import type { TRelayInfo } from '@/types'
import { useEffect, useMemo, useState } from 'react'

export default function RelaysFeed() {
  const { relayUrls, feedInfo } = useFeed()
  const [relayMode, setRelayMode] = useState<{
    urls: string[]
    areAlgoRelays: boolean
  }>()
  const feedId = useMemo(() => {
    if (feedInfo?.feedType === 'relay' && feedInfo.id) {
      return `relay-${feedInfo.id}`
    } else if (feedInfo?.feedType === 'relays' && feedInfo.id) {
      return `relays-${feedInfo.id}`
    }
    return 'relays-default'
  }, [feedInfo])

  useEffect(() => {
    let pending = relayUrls.length
    const onRelayInfo = (relayInfo?: TRelayInfo) => {
      if (pending === 0) return
      const isAlgoRelay = checkAlgoRelay(relayInfo)
      pending--
      // One non-algorithmic relay determines the mode for the whole feed.
      if (!isAlgoRelay || pending === 0) {
        pending = 0
        setRelayMode({ urls: relayUrls, areAlgoRelays: isAlgoRelay })
      }
    }
    for (const url of relayUrls) {
      void relayInfoService.getRelayInfo(url).then(onRelayInfo, () => onRelayInfo())
    }
    return () => {
      pending = 0
    }
  }, [relayUrls])

  if (relayUrls.length && relayMode?.urls !== relayUrls) {
    return null
  }

  return (
    <NormalFeed
      feedId={feedId}
      subRequests={[{ urls: relayUrls, filter: {} }]}
      areAlgoRelays={relayUrls.length === 0 || !!relayMode?.areAlgoRelays}
      showRelayCloseReason
    />
  )
}
