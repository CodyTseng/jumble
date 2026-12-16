import MarkdownContent from '@/components/MarkdownContent'
import { Button } from '@/components/ui/button'
import { copyText } from '@/lib/native-system'
import { getTorrentMetadata } from '@/lib/nip35'
import { cn } from '@/lib/utils'
import { Check, Copy, Magnet, X } from 'lucide-react'
import type { Event } from 'nostr-tools'
import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

function formatSize(bytes: number) {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB']
  let index = 0
  while (bytes >= 1024 && index < units.length - 1) {
    bytes /= 1024
    index++
  }
  return `${Number(bytes.toFixed(2))} ${units[index]}`
}

function CopyMagnetButton({ magnet }: { magnet: string }) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<'idle' | 'copied' | 'failed'>('idle')

  useEffect(() => {
    if (status === 'idle') return
    const timer = setTimeout(() => setStatus('idle'), 2000)
    return () => clearTimeout(timer)
  }, [status])

  const copy = async () => {
    setStatus('idle')
    try {
      await copyText(magnet)
      setStatus('copied')
    } catch {
      setStatus('failed')
    }
  }

  return (
    <Button variant="secondary" size="sm" className="ms-auto" onClick={copy}>
      {status === 'copied' ? <Check /> : status === 'failed' ? <X /> : <Copy />}
      <span aria-live="polite">
        {status === 'copied' && <span className="sr-only">{t('Copied to Clipboard')}</span>}
        {status === 'failed' ? t('Something went wrong') : t('Copy magnet link')}
      </span>
    </Button>
  )
}

export default function Torrent({
  event,
  className,
  showFull
}: {
  event: Event
  className?: string
  showFull: boolean
}) {
  const { t } = useTranslation()
  const { title, files, total, magnet } = useMemo(() => getTorrentMetadata(event), [event])

  return (
    <div className={cn('min-w-0 space-y-2', className)}>
      {title && (
        <h3
          dir="auto"
          className={cn('text-lg font-bold wrap-anywhere', !showFull && 'line-clamp-2')}
        >
          {title}
        </h3>
      )}
      <div className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
        <Magnet className="size-4" />
        <span>BitTorrent</span>
        {total !== undefined && (
          <span>
            · <bdi>{formatSize(total)}</bdi>
          </span>
        )}
        {files.length > 1 && <span>· {t('{{count}} files', { count: files.length })}</span>}
        {magnet && <CopyMagnetButton key={event.id} magnet={magnet} />}
      </div>
      {event.content && (
        <div dir="auto" className="wrap-anywhere">
          <MarkdownContent content={event.content} event={event} />
        </div>
      )}
      {showFull && files.length > 0 && (
        <ul className="text-muted-foreground max-h-60 space-y-1 overflow-y-auto border-t pt-2 text-sm">
          {files.map(({ path, size }, index) => (
            <li key={index} className="flex justify-between gap-3">
              <bdi className="wrap-anywhere">{path}</bdi>
              {size !== undefined && <bdi className="shrink-0">{formatSize(size)}</bdi>}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
