import { useState } from 'react'
import type { PointerEvent } from 'react'
import type { CatalogEvent, SeatView } from '../api/types'
import { campaign, showTitle } from '../artwork'
import { dateBadge } from '../format'

function tilt(event: PointerEvent<HTMLButtonElement>) {
  if (event.pointerType !== 'mouse') return
  const target = event.currentTarget
  const rect = target.getBoundingClientRect()
  const x = (event.clientX - rect.left) / rect.width
  const y = (event.clientY - rect.top) / rect.height
  target.style.setProperty('--turn', (x - .5) * 30 + 'deg')
  target.style.setProperty('--lift', (.5 - y) * 26 + 'deg')
  target.style.setProperty('--glint', x * 135 - 17.5 + '%')
}

export default function TicketPreview({ event, chosen }: { event: CatalogEvent; chosen: SeatView[] }) {
  const [flipped, setFlipped] = useState(false)
  const date = dateBadge(event.startsAt, event.zoneId)
  const seats = chosen.map((s) => s.rowLabel + s.number).join(' · ')
  const details = event.description?.trim() || event.artist || event.venueName
  return (
    <button className="pass-wrap" type="button" aria-label={flipped ? 'Show ticket preview' : 'Flip ticket for event details'}
      aria-expanded={flipped} aria-description={flipped ? details : undefined} onClick={() => setFlipped(!flipped)}
      onPointerMove={tilt} onPointerLeave={(e) => {
        for (const key of ['--turn', '--lift', '--glint']) e.currentTarget.style.removeProperty(key)
      }}>
      <span className="pass-tilt">
        <span className="pass-object">
          <span className="pass-face pass-front" aria-hidden="true">
            <span className="pass-art">
              <img src={campaign(event)} alt="" width="504" height="330" />
              <span className="pass-label">Surge &nbsp; / &nbsp; Preview</span>
              <strong>{showTitle(event.title)}</strong>
              <span className="pass-seats" key={seats}>{seats || 'Flip for details ↻'}</span>
            </span>
            <span className="pass-stub">
              <b>{date.day}</b>{date.month}<i />
            </span>
          </span>
          <span className="pass-face pass-back" aria-hidden={!flipped}>
            <span className="pass-label">About the show</span>
            <span>{details}</span>
            <span className="pass-label">Back to preview ↻</span>
          </span>
        </span>
      </span>
    </button>
  )
}
