import { Button } from '@/components/ui/button'
import { useNostr } from '@/providers/NostrProvider'
import { useDraftCounts } from '@/services/post-draft.service'
import { useTranslation } from 'react-i18next'

export default function DraftsButton({ onClick }: { onClick: () => void }) {
  const { t } = useTranslation()
  const { pubkey } = useNostr()
  const counts = useDraftCounts(pubkey ?? undefined)
  const badge = counts.draft + counts.pending + counts.failed

  return (
    <Button
      type="button"
      variant="ghost"
      onClick={onClick}
      className="text-muted-foreground hover:text-foreground relative"
    >
      {t('Drafts')}
      {badge > 0 && (
        <span className="bg-primary text-primary-foreground absolute -end-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] leading-none font-semibold">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </Button>
  )
}
