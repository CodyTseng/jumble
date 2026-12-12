import { createProfileDraftEvent } from '@/lib/draft-event'
import { formatError } from '@/lib/error'
import { isEmail } from '@/lib/utils'
import { PublishAttempt } from '@/lib/publish-attempt'
import { useNostr } from '@/providers/NostrProvider'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import lightningService from '@/services/lightning.service'
import storage from '@/services/local-storage.service'
import { onConnected, onDisconnected } from '@getalby/bitcoin-connect-react'
import { GetInfoResponse, WebLNProvider } from '@webbtc/webln-types'
import { createContext, useContext, useEffect, useState } from 'react'

type TZapContext = {
  queueLightningAddress: (address: string) => void
  isWalletConnected: boolean
  provider: WebLNProvider | null
  walletInfo: GetInfoResponse | null
  defaultZapSats: number
  updateDefaultSats: (sats: number) => void
  defaultZapComment: string
  updateDefaultComment: (comment: string) => void
  quickZap: boolean
  updateQuickZap: (quickZap: boolean) => void
}

const ZapContext = createContext<TZapContext | undefined>(undefined)

export const useZap = () => {
  const context = useContext(ZapContext)
  if (!context) {
    throw new Error('useZap must be used within a ZapProvider')
  }
  return context
}

export function ZapProvider({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation()
  const { account, profile, profileEvent, isAccountDataComplete, publish, updateProfileEvent } =
    useNostr()
  const [pending, setPending] = useState<{ account: typeof account; address: string }>()
  const [defaultZapSats, setDefaultZapSats] = useState<number>(storage.getDefaultZapSats())
  const [defaultZapComment, setDefaultZapComment] = useState<string>(storage.getDefaultZapComment())
  const [quickZap, setQuickZap] = useState<boolean>(storage.getQuickZap())
  const [isWalletConnected, setIsWalletConnected] = useState(false)
  const [provider, setProvider] = useState<WebLNProvider | null>(null)
  const [walletInfo, setWalletInfo] = useState<GetInfoResponse | null>(null)

  useEffect(() => {
    const unSubOnConnected = onConnected((provider) => {
      setIsWalletConnected(true)
      setWalletInfo(null)
      setProvider(provider)
      lightningService.provider = provider
      provider.getInfo().then(setWalletInfo)
    })
    const unSubOnDisconnected = onDisconnected(() => {
      setPending(undefined)
      setIsWalletConnected(false)
      setProvider(null)
      lightningService.provider = null
    })

    return () => {
      unSubOnConnected()
      unSubOnDisconnected()
    }
  }, [])

  // The wallet connection can outlive its setup page. Keep the pending write
  // tied to the login that requested it, never to the next signed-in user.
  useEffect(() => {
    if (!pending) return
    if (!account || pending.account !== account) {
      setPending(undefined)
      return
    }
    if (!isAccountDataComplete) return
    const attempt = new PublishAttempt()
    const updateUserProfile = async (address: string) => {
      try {
        // If the profile already has a lightning address, do nothing
        if (profile?.lightningAddress) {
          return
        }

        const profileContent = profileEvent ? JSON.parse(profileEvent.content) : {}
        if (isEmail(address)) {
          profileContent.lud16 = address
        } else if (address.startsWith('lnurl')) {
          profileContent.lud06 = address
        } else {
          throw new Error(t('Invalid Lightning Address'))
        }

        if (!profileContent.nip05) {
          profileContent.nip05 = address
        }

        const profileDraftEvent = createProfileDraftEvent(
          JSON.stringify(profileContent),
          profileEvent?.tags
        )
        const newProfileEvent = await publish(profileDraftEvent, { attempt })
        await updateProfileEvent(newProfileEvent)
      } catch (error) {
        if (attempt.signal.aborted) return
        const errors = formatError(error)
        errors.forEach((err) => {
          toast.error(`${t('Failed to update profile with Lightning Address')}: ${err}`, {
            duration: 10_000
          })
        })
      }
    }

    void updateUserProfile(pending.address).finally(() => {
      if (!attempt.signal.aborted)
        setPending((current) => (current === pending ? undefined : current))
    })
    return () => {
      attempt.cancel()
    }
  }, [pending, account, isAccountDataComplete])

  const updateDefaultSats = (sats: number) => {
    storage.setDefaultZapSats(sats)
    setDefaultZapSats(sats)
  }

  const updateDefaultComment = (comment: string) => {
    storage.setDefaultZapComment(comment)
    setDefaultZapComment(comment)
  }

  const updateQuickZap = (quickZap: boolean) => {
    storage.setQuickZap(quickZap)
    setQuickZap(quickZap)
  }

  return (
    <ZapContext.Provider
      value={{
        queueLightningAddress: (address) => setPending({ account, address }),
        isWalletConnected,
        provider,
        walletInfo,
        defaultZapSats,
        updateDefaultSats,
        defaultZapComment,
        updateDefaultComment,
        quickZap,
        updateQuickZap
      }}
    >
      {children}
    </ZapContext.Provider>
  )
}
