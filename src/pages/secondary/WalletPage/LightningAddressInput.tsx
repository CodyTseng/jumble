import AccountDataLoading from '@/components/AccountDataLoading'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SettingsRow } from '@/components/ui/settings'
import { createProfileDraftEvent } from '@/lib/draft-event'
import { formatError } from '@/lib/error'
import { isEmail } from '@/lib/utils'
import { useNostr } from '@/providers/NostrProvider'
import { Loader } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

export default function LightningAddressInput() {
  const { t } = useTranslation()
  const {
    account,
    profile,
    profileEvent,
    isAccountDataReady,
    retryAccountRead,
    publish,
    updateProfileEvent
  } = useNostr()
  const [draftAddress, setDraftAddress] = useState<string>()
  const lightningAddress = draftAddress ?? profile?.lightningAddress ?? ''
  const hasChanged = draftAddress !== undefined
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setDraftAddress(undefined)
  }, [account])

  if (retryAccountRead) return <AccountDataLoading />
  if (!profile || !profileEvent) {
    return null
  }

  const handleSave = async () => {
    setSaving(true)
    const profileContent = profileEvent ? JSON.parse(profileEvent.content) : {}
    if (lightningAddress.startsWith('lnurl')) {
      profileContent.lud06 = lightningAddress
    } else if (isEmail(lightningAddress)) {
      profileContent.lud16 = lightningAddress
    } else if (lightningAddress) {
      toast.error(t('Invalid Lightning Address. Please enter a valid Lightning Address or LNURL.'))
      setSaving(false)
      return
    } else {
      delete profileContent.lud16
    }

    const profileDraftEvent = createProfileDraftEvent(
      JSON.stringify(profileContent),
      profileEvent?.tags
    )
    try {
      const newProfileEvent = await publish(profileDraftEvent)
      await updateProfileEvent(newProfileEvent)
      setDraftAddress((value) => (value === lightningAddress ? undefined : value))
    } catch (error) {
      const errors = formatError(error)
      errors.forEach((err) => {
        toast.error(`${t('Failed to update profile with Lightning Address')}: ${err}`, {
          duration: 10_000
        })
      })
    } finally {
      setSaving(false)
    }
  }

  return (
    <SettingsRow layout="stacked" title={t('Lightning Address (or LNURL)')} htmlFor="ln-address">
      <div className="flex w-full items-center gap-2">
        <Input
          id="ln-address"
          disabled={!isAccountDataReady}
          placeholder="xxxxxxxx@xxx.xxx"
          value={lightningAddress}
          onChange={(e) => setDraftAddress(e.target.value)}
        />
        <Button
          onClick={handleSave}
          disabled={!isAccountDataReady || saving || !hasChanged}
          className="w-20"
        >
          {saving ? <Loader className="animate-spin" /> : t('Save')}
        </Button>
      </div>
    </SettingsRow>
  )
}
