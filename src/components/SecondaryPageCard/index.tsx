import ClickableCard from '@/components/ClickableCard'
import { isElectron, isNative } from '@/lib/platform'
import { useSecondaryPage } from '@/PageManager'
import type { ComponentPropsWithoutRef, MouseEvent } from 'react'

type SecondaryPageCardProps = Omit<
  ComponentPropsWithoutRef<typeof ClickableCard>,
  'onAuxClick' | 'onMouseDown'
> & {
  to?: string
  onNavigate?: () => void
}

export default function SecondaryPageCard({
  to,
  onClick,
  onNavigate,
  ...props
}: SecondaryPageCardProps) {
  const { push } = useSecondaryPage()
  const newTabPath = !isElectron() && !isNative() ? to : undefined

  const openInNewTab = (event: MouseEvent, path: string) => {
    event.preventDefault()
    onNavigate?.()
    window.open(path, '_blank', 'noopener')
  }

  return (
    <ClickableCard
      {...props}
      onClick={(event) => {
        if (event.defaultPrevented || event.button !== 0) return
        const selection = window.getSelection()
        if (
          selection &&
          !selection.isCollapsed &&
          selection.getRangeAt(0).intersectsNode(event.currentTarget)
        ) {
          return
        }
        if (newTabPath && (event.metaKey || event.ctrlKey)) {
          openInNewTab(event, newTabPath)
          return
        }
        onNavigate?.()
        if (onClick) onClick(event)
        else if (to) push(to)
      }}
      onMouseDown={
        newTabPath
          ? (event) => {
              // Middle-click outside a link can start browser autoscroll.
              if (event.button === 1) event.preventDefault()
            }
          : undefined
      }
      onAuxClick={
        newTabPath
          ? (event) => {
              if (event.button === 1 && !event.defaultPrevented) openInNewTab(event, newTabPath)
            }
          : undefined
      }
    />
  )
}
