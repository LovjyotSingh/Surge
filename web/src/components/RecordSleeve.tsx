import { useRef } from 'react'
import type { PointerEvent } from 'react'
import type { CatalogEvent } from '../api/types'
import { artwork, hasWideArt, showTitle } from '../artwork'
import { dateBadge, formatPriceRange } from '../format'
import Icon from './Icons'

interface Props {
  event: CatalogEvent
  onSlide: (direction: number) => void
  multiple: boolean
  flipped: boolean
  onFlip: () => void
}

// Keep the button mounted while changing records so arrow-key navigation retains focus.
export default function RecordSleeve({ event: show, onSlide, multiple, flipped, onFlip }: Props) {
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const date = dateBadge(show.startsAt, show.zoneId)
  const price = formatPriceRange(show.minPriceInr, show.maxPriceInr)
  const notes = show.description?.trim() || showTitle(show.title)
  const side = flipped ? 'Show cover' : 'Flip cover for event details'

  function move(e: PointerEvent<HTMLButtonElement>) {
    if (!e.isPrimary) return
    const b = e.currentTarget
    const start = drag.current
    if (start && start.id === e.pointerId) {
      b.style.setProperty('--drag', Math.max(-55, Math.min(55, (e.clientX - start.x) * .45)) + 'px')
    }
    if (e.pointerType !== 'mouse') return
    const bounds = b.getBoundingClientRect()
    const x = (e.clientX - bounds.left) / bounds.width
    const y = (e.clientY - bounds.top) / bounds.height
    b.style.setProperty('--yaw', (x - .5) * 24 + 'deg')
    b.style.setProperty('--pitch', (.5 - y) * 20 + 'deg')
    b.style.setProperty('--glare', (1 - x) * 100 + '%')
  }

  function finish(e: PointerEvent<HTMLButtonElement>) {
    const start = drag.current
    if (!start || start.id !== e.pointerId) return
    drag.current = null
    e.currentTarget.style.removeProperty('--drag')
    if (e.type === 'pointercancel') return
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    swiped.current = Math.abs(dx) > 12 || Math.abs(dy) > 12
    if (Math.abs(dx) >= Math.max(38, Math.abs(dy) * 1.4)) onSlide(dx < 0 ? 1 : -1)
  }

  return (
    <button type="button" className="record" aria-label={side}
      aria-description={flipped ? notes + ' ' + price : undefined} aria-expanded={flipped}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return
        swiped.current = false
        if (!multiple) return
        e.currentTarget.setPointerCapture?.(e.pointerId)
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
      }}
      onPointerMove={move} onPointerCancel={finish} onPointerUp={finish}
      onPointerLeave={(e) => {
        for (const key of ['--yaw', '--pitch', '--glare']) e.currentTarget.style.removeProperty(key)
      }}
      onClick={(e) => {
        if (e.detail && swiped.current) return
        onFlip()
      }}>
      <span className="album" aria-hidden="true">
        <span className="platter" key={show.id}>
          <span className="vinyl">
            <span className="label-print"><b>Surge</b><i />{show.city}</span>
          </span>
          <span className="jacket">
            <span className="sleeve-front">
              <img className={hasWideArt(show) ? 'wide' : ''} src={artwork(show)} width="600" height="600"
                alt="" draggable={false} fetchPriority="high" />
              <span className="imprint"><svg viewBox="0 0 36 32" fill="currentColor"><path d="M12 1h24l-6 8H6zm-6 11h23l-6 8H0zm0 11h24l-6 8H0z" /></svg>Surge</span>
              <span className="pressing">{show.city}<i className="barcode" /></span>
              <span className="sticker"><b>{date.day}</b>{date.month}</span>
            </span>
            <span className="sleeve-back">
              <span className="liner"><Icon name="bolt" fill /> {show.category} / {show.city}</span>
              <strong>{show.artist || showTitle(show.title)}</strong>
              <span className="notes">{notes}</span>
              <span className="range">{price}</span>
              <i className="barcode" />
            </span>
          </span>
        </span>
      </span>
      <span className="flip-hint" aria-hidden="true"><Icon name="flip" size={17} />{flipped ? 'Show cover' : 'Flip cover'}</span>
    </button>
  )
}
