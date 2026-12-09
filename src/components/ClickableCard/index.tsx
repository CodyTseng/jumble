import { isClickInsideNestedCardOrControl } from '@/lib/utils'
import { forwardRef, HTMLAttributes, MouseEvent, MouseEventHandler } from 'react'

function forCard(handler: MouseEventHandler<HTMLDivElement> | undefined) {
  if (!handler) return
  return (event: MouseEvent<HTMLDivElement>) => {
    if (!isClickInsideNestedCardOrControl(event)) handler(event)
  }
}

const ClickableCard = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ onClick, onAuxClick, onMouseDown, children, ...rest }, ref) => {
    return (
      <div
        ref={ref}
        {...rest}
        data-clickable-card
        onClick={forCard(onClick)}
        onAuxClick={forCard(onAuxClick)}
        onMouseDown={forCard(onMouseDown)}
      >
        {children}
      </div>
    )
  }
)
ClickableCard.displayName = 'ClickableCard'

export default ClickableCard
