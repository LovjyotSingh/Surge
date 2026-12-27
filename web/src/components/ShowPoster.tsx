import { useRef } from 'react'
import type { PointerEvent } from 'react'
import type { CatalogEvent } from '../api/types'
import { campaign, isPanorama, showTitle } from '../artwork'
import { dateBadge, formatPriceRange } from '../format'
import Icon from './Icons'

interface Props {
  event: CatalogEvent
  onSlide: (direction: number) => void
  multiple: boolean
  flipped: boolean
  onFlip: () => void
}

// Keep the button mounted while changing shows so arrow-key navigation retains focus.
export default function ShowPoster({ event: show, onSlide, multiple, flipped, onFlip }: Props) {
  const drag = useRef<{ id: number; x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const date = dateBadge(show.startsAt, show.zoneId)
  const price = formatPriceRange(show.minPriceInr, show.maxPriceInr)
  const notes = show.description?.trim() || showTitle(show.title)
  const side = flipped ? 'Back to poster' : 'Show info'

  function move(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const b = e.currentTarget
    const start = drag.current
    if (multiple && start && start.id === e.pointerId) {
      b.style.setProperty('--drag', Math.max(-55, Math.min(55, (e.clientX - start.x) * .45)) + 'px')
    }
    if (e.pointerType !== 'mouse') return
    const bounds = b.getBoundingClientRect()
    const x = (e.clientX - bounds.left) / bounds.width
    const y = (e.clientY - bounds.top) / bounds.height
    b.style.setProperty('--yaw', (x - .5) * 14 + 'deg')
    b.style.setProperty('--pitch', (.5 - y) * 12 + 'deg')
    b.style.setProperty('--glare', (1 - x) * 100 + '%')
  }

  function finish(e: PointerEvent<HTMLDivElement>) {
    const start = drag.current
    if (!start || start.id !== e.pointerId) return
    drag.current = null
    e.currentTarget.style.removeProperty('--drag')
    if (e.type === 'pointercancel') return
    const dx = e.clientX - start.x
    const dy = e.clientY - start.y
    swiped.current = Math.abs(dx) > 12 || Math.abs(dy) > 12
    if (!swiped.current && e.target === e.currentTarget) onFlip()
    if (multiple && Math.abs(dx) >= Math.max(38, Math.abs(dy) * 1.4)) onSlide(dx < 0 ? 1 : -1)
  }

  return (
    <div className="show-poster" data-open={flipped}
      onPointerDown={(e) => {
        if (!e.isPrimary || e.button !== 0) return
        swiped.current = false
        const target = (e.target as Element).closest('button') ?? e.currentTarget
        target.setPointerCapture?.(e.pointerId)
        drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
      }}
      onPointerMove={move} onPointerCancel={finish} onPointerUp={finish}
      onPointerLeave={(e) => {
        for (const key of ['--yaw', '--pitch', '--glare']) e.currentTarget.style.removeProperty(key)
      }}>
      <span className="photo" key={show.id} aria-hidden="true">
        <img className={isPanorama(show) ? 'panorama' : ''} src={campaign(show)}
          alt="" draggable={false} fetchPriority="high" width="2022" height="778" />
        <span className="stage-light" />
      </span>
      <span className="poster-info">
        <button type="button" className="flip-ticket" aria-label={side} aria-expanded={flipped}
          aria-description={flipped ? notes + ' ' + price : undefined}
          onClick={e => { if (!e.detail || !swiped.current) onFlip() }}>
          <span className="ticket-tab"><Icon name="flip" size={16} /> Show info</span>
          <span className="ticket-notes" aria-hidden="true">
            <span className="pass-date"><b>{date.day}</b>{date.month}<i className="barcode" /></span>
            <span className="pass-text">
              <b>{show.artist || showTitle(show.title)}</b>
              <span>{notes}</span>
              <strong>{price}</strong>
              <span><Icon name="flip" size={15} /> Back to poster</span>
            </span>
          </span>
        </button>
      </span>
    </div>
  )
}
