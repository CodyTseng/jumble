import AccountDataLoading from '@/components/AccountDataLoading'
import Uploader, { type UploaderHandle } from '@/components/PostEditor/Uploader'
import ProfileBanner from '@/components/ProfileBanner'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import SecondaryPageLayout from '@/layouts/SecondaryPageLayout'
import { createProfileDraftEvent } from '@/lib/draft-event'
import { formatError } from '@/lib/error'
import { generateImageByPubkey } from '@/lib/pubkey'
import { cn, isEmail } from '@/lib/utils'
import { useSecondaryPage } from '@/PageManager'
import { useNostr } from '@/providers/NostrProvider'
import { ImageUp, Loader } from 'lucide-react'
import { forwardRef, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

const PROFILE_IMAGE_ACCEPT = 'image/*,image/gif,.gif'
const MAX_AVATAR_FILE_SIZE_MB = 10
const MAX_AVATAR_FILE_SIZE = MAX_AVATAR_FILE_SIZE_MB * 1024 * 1024

const ProfileEditorPage = forwardRef(({ index }: { index?: number }, ref) => {
  const { t } = useTranslation()
  const { pop } = useSecondaryPage()
  const { account, profile, profileEvent, isAccountDataReady, publish, updateProfileEvent } =
    useNostr()
  const [changes, setChanges] = useState<
    Partial<{
      banner: string
      avatar: string
      username: string
      about: string
      website: string
      nip05: string
      lightningAddress: string
      silentPaymentAddress: string
    }>
  >({})
  const [nip05Error, setNip05Error] = useState('')
  const [lightningAddressError, setLightningAddressError] = useState('')
  const [silentPaymentAddressError, setSilentPaymentAddressError] = useState('')
  const [saving, setSaving] = useState(false)
  const [uploadingBanner, setUploadingBanner] = useState(false)
  const [uploadingAvatar, setUploadingAvatar] = useState(false)
  const bannerUploader = useRef<UploaderHandle>(null)
  const avatarUploader = useRef<UploaderHandle>(null)
  const bannerUploadLabel = `${t('Upload')} · ${t('Banner URL')}`
  const avatarUploadLabel = `${t('Upload')} · ${t('Avatar URL')}`
  const defaultImage = useMemo(
    () => (account ? generateImageByPubkey(account.pubkey) : undefined),
    [account]
  )

  useEffect(() => {
    setChanges({})
  }, [account])

  if (!account || !profile) return null
  if (!isAccountDataReady) {
    return (
      <SecondaryPageLayout ref={ref} index={index} title={profile.username}>
        <AccountDataLoading />
      </SecondaryPageLayout>
    )
  }

  const originalUsername = profile.original_username ?? ''

  // Late relay results may update untouched fields without replacing user input.
  const {
    banner = profile.banner ?? '',
    avatar = profile.avatar ?? '',
    username = originalUsername,
    about = profile.about ?? '',
    website = profile.website ?? '',
    nip05 = profile.nip05 ?? '',
    lightningAddress = profile.lightningAddress ?? '',
    silentPaymentAddress = profile.sp ?? ''
  } = changes
  const hasChanged = Object.keys(changes).length > 0

  const save = async () => {
    if (nip05 && !isEmail(nip05)) {
      setNip05Error(t('Invalid NIP-05 address'))
      return
    }

    const oldProfileContent = profileEvent ? JSON.parse(profileEvent.content) : {}
    const newProfileContent = {
      ...oldProfileContent,
      about,
      website,
      nip05,
      banner,
      picture: avatar
    }

    // Other clients may store a separate handle, or have no name fields at all.
    if (username !== originalUsername) {
      newProfileContent.display_name = username
      newProfileContent.displayName = username
      newProfileContent.name = username
    }

    if (lightningAddress) {
      if (isEmail(lightningAddress)) {
        newProfileContent.lud16 = lightningAddress
      } else if (lightningAddress.startsWith('lnurl')) {
        newProfileContent.lud06 = lightningAddress
      } else {
        setLightningAddressError(t('Invalid Lightning Address'))
        return
      }
    } else {
      delete newProfileContent.lud16
    }

    if (silentPaymentAddress) {
      if (silentPaymentAddress.startsWith('sp1')) {
        newProfileContent.sp = silentPaymentAddress
      } else {
        setSilentPaymentAddressError(t('Silent Payment address must start with sp1'))
        return
      }
    } else {
      delete newProfileContent.sp
    }

    setSaving(true)
    const profileDraftEvent = createProfileDraftEvent(
      JSON.stringify(newProfileContent),
      profileEvent?.tags
    )
    try {
      const newProfileEvent = await publish(profileDraftEvent)
      await updateProfileEvent(newProfileEvent)
      setSaving(false)
      pop()
    } catch (error) {
      setSaving(false)
      const errors = formatError(error)
      errors.forEach((err) => {
        toast.error(`${t('Failed to save profile')}: ${err}`, { duration: 10_000 })
      })
    }
  }

  const onBannerUploadSuccess = ({ url }: { url: string }) => {
    setChanges((prev) => ({ ...prev, banner: url }))
  }

  const onAvatarUploadSuccess = ({ url }: { url: string }) => {
    setChanges((prev) => ({ ...prev, avatar: url }))
  }

  const controls = (
    <div className="pe-3">
      <Button
        className="w-16 rounded-full"
        onClick={save}
        disabled={saving || uploadingAvatar || uploadingBanner || !hasChanged}
      >
        {saving ? <Loader className="animate-spin" /> : t('Save')}
      </Button>
    </div>
  )

  return (
    <SecondaryPageLayout ref={ref} index={index} title={profile.username} controls={controls}>
      <div className="relative mb-2">
        <ProfileBanner banner={banner} pubkey={account.pubkey} />
        <Uploader
          ref={bannerUploader}
          onUploadSuccess={onBannerUploadSuccess}
          onUploadStart={() => setUploadingBanner(true)}
          onUploadEnd={() => setUploadingBanner(false)}
          className="absolute inset-0 z-10 flex items-end justify-end p-2"
          accept={PROFILE_IMAGE_ACCEPT}
          multiple={false}
        >
          {(openFilePicker) => (
            <ImageUploadButton
              label={bannerUploadLabel}
              overImage
              uploading={uploadingBanner}
              disabled={saving}
              onClick={openFilePicker}
            />
          )}
        </Uploader>
        <div className="border-background absolute start-4 bottom-0 z-10 size-24 translate-y-1/2 rounded-full border-4">
          <Avatar className="size-full">
            <AvatarImage src={avatar || undefined} alt="" className="object-cover object-center" />
            <AvatarFallback>
              <img src={defaultImage} alt="" />
            </AvatarFallback>
          </Avatar>
          <Uploader
            ref={avatarUploader}
            onUploadSuccess={onAvatarUploadSuccess}
            onUploadStart={() => setUploadingAvatar(true)}
            onUploadEnd={() => setUploadingAvatar(false)}
            className="absolute inset-0 -me-2 -mb-2 flex items-end justify-end"
            accept={PROFILE_IMAGE_ACCEPT}
            multiple={false}
            validateFile={(file) =>
              file.size > MAX_AVATAR_FILE_SIZE
                ? t('Avatar image must be {{size}} MB or smaller', {
                    size: MAX_AVATAR_FILE_SIZE_MB
                  })
                : undefined
            }
          >
            {(openFilePicker) => (
              <ImageUploadButton
                label={avatarUploadLabel}
                overImage
                uploading={uploadingAvatar}
                disabled={saving}
                onClick={openFilePicker}
              />
            )}
          </Uploader>
        </div>
      </div>
      <div className="flex flex-col gap-4 px-4 pt-14">
        <Item>
          <Label htmlFor="profile-username-input">{t('Display Name')}</Label>
          <Input
            id="profile-username-input"
            value={username}
            onChange={(e) => {
              const next = { ...changes }
              if (e.target.value === originalUsername) delete next.username
              else next.username = e.target.value
              setChanges(next)
            }}
          />
        </Item>
        <Item>
          <Label htmlFor="profile-about-textarea">{t('Bio')}</Label>
          <Textarea
            id="profile-about-textarea"
            dir="auto"
            rows={2}
            className="supports-not-[field-sizing:content]:resize-y field-sizing-content max-h-64 min-h-16"
            value={about}
            onChange={(e) => setChanges({ ...changes, about: e.target.value })}
          />
        </Item>
        <Item>
          <Label htmlFor="profile-website-input">{t('Website')}</Label>
          <Input
            id="profile-website-input"
            value={website}
            onChange={(e) => setChanges({ ...changes, website: e.target.value })}
          />
        </Item>
        <Item>
          <Label htmlFor="profile-nip05-input">{t('Nostr Address (NIP-05)')}</Label>
          <Input
            id="profile-nip05-input"
            value={nip05}
            onChange={(e) => {
              setNip05Error('')
              setChanges({ ...changes, nip05: e.target.value })
            }}
            className={nip05Error ? 'border-destructive' : ''}
          />
          {nip05Error && <div className="text-destructive ps-3 text-xs">{nip05Error}</div>}
        </Item>
        <Item>
          <Label htmlFor="profile-lightning-address-input">
            {t('Lightning Address (or LNURL)')}
          </Label>
          <Input
            id="profile-lightning-address-input"
            value={lightningAddress}
            onChange={(e) => {
              setLightningAddressError('')
              setChanges({ ...changes, lightningAddress: e.target.value })
            }}
            className={lightningAddressError ? 'border-destructive' : ''}
          />
          {lightningAddressError && (
            <div className="text-destructive ps-3 text-xs">{lightningAddressError}</div>
          )}
        </Item>
        <Item>
          <Label htmlFor="profile-sp-address-input">{t('Silent Payment Address (BIP 352)')}</Label>
          <Input
            id="profile-sp-address-input"
            value={silentPaymentAddress}
            placeholder="sp1qq..."
            onChange={(e) => {
              setSilentPaymentAddressError('')
              setChanges({ ...changes, silentPaymentAddress: e.target.value })
            }}
            className={silentPaymentAddressError ? 'border-destructive' : ''}
          />
          {silentPaymentAddressError && (
            <div className="text-destructive ps-3 text-xs">{silentPaymentAddressError}</div>
          )}
        </Item>
        <Item>
          <Label htmlFor="profile-avatar-url-input">{t('Avatar URL')}</Label>
          <div className="flex items-center gap-2">
            <Input
              id="profile-avatar-url-input"
              value={avatar}
              placeholder="https://..."
              onChange={(e) => setChanges({ ...changes, avatar: e.target.value })}
            />
            <ImageUploadButton
              label={avatarUploadLabel}
              uploading={uploadingAvatar}
              disabled={saving}
              onClick={() => avatarUploader.current?.openFilePicker()}
            />
          </div>
        </Item>
        <Item>
          <Label htmlFor="profile-banner-url-input">{t('Banner URL')}</Label>
          <div className="flex items-center gap-2">
            <Input
              id="profile-banner-url-input"
              value={banner}
              placeholder="https://..."
              onChange={(e) => setChanges({ ...changes, banner: e.target.value })}
            />
            <ImageUploadButton
              label={bannerUploadLabel}
              uploading={uploadingBanner}
              disabled={saving}
              onClick={() => bannerUploader.current?.openFilePicker()}
            />
          </div>
        </Item>
      </div>
    </SecondaryPageLayout>
  )
})
ProfileEditorPage.displayName = 'ProfileEditorPage'
export default ProfileEditorPage

function Item({ children }: { children: React.ReactNode }) {
  return <div className="grid gap-2">{children}</div>
}

// The preview button's hit area spans the image while its focus ring stays on the badge.
function ImageUploadButton({
  label,
  uploading,
  overImage = false,
  disabled,
  onClick
}: {
  label: string
  uploading: boolean
  overImage?: boolean
  disabled: boolean
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      variant="outline"
      size="icon"
      className={cn(
        'aria-disabled:cursor-default [&_svg]:size-5',
        overImage
          ? "hover:bg-background hover:border-foreground size-11 rounded-full shadow-sm after:absolute after:inset-0 after:content-['']"
          : 'size-10'
      )}
      aria-label={label}
      title={label}
      aria-busy={uploading}
      aria-disabled={uploading || disabled}
      onClick={() => {
        if (!uploading && !disabled) onClick()
      }}
    >
      {uploading ? <Loader className="animate-spin" /> : <ImageUp />}
    </Button>
  )
}
