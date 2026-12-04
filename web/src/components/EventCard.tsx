import { useState } from 'react'
import { Link } from 'react-router'
import type { CatalogEvent } from '../api/types'
import { cssVars } from '../cssVars'
import { capitalize, dateBadge, formatInr, formatSaleTime, seatsLeftText } from '../format'

function saleIsOpen(e: CatalogEvent, now: number): boolean {
  return Date.parse(e.saleOpensAt) <= now
}

function SalePill({ event: e, now }: { event: CatalogEvent; now: number }) {
  if (e.seatsLeft <= 0) return null
  if (saleIsOpen(e, now)) return <span className="pill live">On sale</span>
  const opens = dateBadge(e.saleOpensAt, e.zoneId)
  return (
    <span className="pill soon">
      Opens {Number(opens.day)} {opens.month}
    </span>
  )
}

export default function EventCard({ event: e }: { event: CatalogEvent }) {
  const [now] = useState(() => Date.now())
  const badge = dateBadge(e.startsAt, e.zoneId)
  const leftPct = e.totalSeats > 0 ? Math.max(0, Math.min(100, (e.seatsLeft / e.totalSeats) * 100)) : 0
  return (
    <li className="ev-card glow">
      <div className="ev-top">
        <div className="ev-date" aria-hidden="true">
          <span className="d">{badge.day}</span>
          <span className="m">{badge.month}</span>
        </div>
        <SalePill event={e} now={now} />
      </div>
      <div className="ev-body">
        <p className="label">
          {capitalize(e.category)} · {e.city}
        </p>
        <h3>
          <Link to={`/events/${e.id}`}>{e.title}</Link>
        </h3>
        {e.artist && <p className="ev-artist">{e.artist}</p>}
        <p className="ev-meta">{e.venueName}</p>
        <p className="ev-meta">{formatSaleTime(e.startsAt, e.zoneId)}</p>
      </div>
      <div className="ev-foot">
        <p className="ev-foot-row">
          <span>
            from <b>{formatInr(e.minPriceInr)}</b>
          </span>
          <span className="sr-only">, </span>
          <span>{seatsLeftText(e.seatsLeft)}</span>
        </p>
        <div className="meter" aria-hidden="true">
          <i style={cssVars({ '--p': `${leftPct}%` })} />
        </div>
      </div>
    </li>
  )
}
