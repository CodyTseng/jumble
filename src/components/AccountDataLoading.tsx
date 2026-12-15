import { Button } from '@/components/ui/button'
import { useNostr } from '@/providers/NostrProvider'
import { useTranslation } from 'react-i18next'

export default function AccountDataLoading() {
  const { t } = useTranslation()
  const { retryAccountRead } = useNostr()
  return (
    <div className="text-muted-foreground py-4 text-center text-sm">
      {retryAccountRead ? (
        <>
          <div>{t('Try again later or check your connection')}</div>
          <Button variant="link" onClick={retryAccountRead}>
            {t('Retry')}
          </Button>
        </>
      ) : (
        t('loading...')
      )}
    </div>
  )
}
