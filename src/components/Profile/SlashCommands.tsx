import { useNipCdCatalog } from '@/hooks/useNipCdCatalog'
import { toProfileSlashCommands } from '@/lib/link'
import { useSecondaryPage } from '@/PageManager'
import { useTranslation } from 'react-i18next'

export default function SlashCommands({ pubkey }: { pubkey: string }) {
  const { t } = useTranslation()
  const { push } = useSecondaryPage()
  const { events, loading } = useNipCdCatalog(pubkey)

  if (loading || !events.length) return null

  return (
    <button
      type="button"
      className="flex w-fit cursor-pointer items-center gap-1 hover:underline"
      onClick={() => push(toProfileSlashCommands(pubkey))}
    >
      {events.length}
      <span className="text-muted-foreground">{t('Slash commands')}</span>
    </button>
  )
}
