import { isValidPubkey } from '@/lib/pubkey'
import nipCdService from '@/services/nip-cd.service'
import type { Event } from 'nostr-tools'
import { useEffect, useState } from 'react'

export function useNipCdCatalog(executor?: string) {
  const [catalog, setCatalog] = useState<{ executor: string; events: Event[]; loading: boolean }>()

  useEffect(() => {
    if (!executor || !isValidPubkey(executor)) return
    let cancelled = false
    let loading = true
    let latest: Event[] | undefined
    const unsubscribe = nipCdService.subscribeCatalog(executor, (events) => {
      latest = events
      setCatalog({ executor, events, loading })
    })

    const load = async () => {
      const cached = await nipCdService.getCachedDefinitionEvents(executor)
      if (cancelled) return
      setCatalog({ executor, events: latest ?? cached, loading })

      await nipCdService.refresh(executor)
      if (cancelled) return
      const events = await nipCdService.getCachedDefinitionEvents(executor)
      if (cancelled) return
      loading = false
      setCatalog({ executor, events: latest ?? events, loading })
    }
    void load()

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [executor])

  const current = catalog?.executor === executor ? catalog : undefined
  return {
    events: current?.events ?? [],
    loading: current?.loading ?? (!!executor && isValidPubkey(executor))
  }
}
