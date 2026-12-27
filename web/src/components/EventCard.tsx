import { useState } from 'react'
import { Link } from 'react-router'
import type { CatalogEvent } from '../api/types'
import { campaign, isPanorama, showTitle } from '../artwork'
import { capitalize, dateBadge, formatInr, formatSaleTime, seatsLeftText } from '../format'
import { SaveButton } from './Saved'
import Icon from './Icons'

export default function EventCard({ event: e }: { event: CatalogEvent }) {
  const badge = dateBadge(e.startsAt, e.zoneId)
  const opens = dateBadge(e.saleOpensAt, e.zoneId)
  const title = showTitle(e.title)
  const [now] = useState(() => Date.now())
  const past = Date.parse(e.startsAt) < now
  const upcoming = Date.parse(e.saleOpensAt) > now && e.seatsLeft > 0
  return (
    <li className="ev-card" data-category={e.category}>
      <div className="poster">
        <img src={campaign(e)} className={isPanorama(e) ? 'wide-art' : undefined} width="504" height="330" loading="lazy" alt="" />
        <span className="poster-genre" aria-hidden="true">{capitalize(e.category)}</span>
      </div>
      <div className="date-tile" aria-hidden="true"><b>{badge.day}</b>{badge.month}</div>
      <SaveButton id={e.id} title={title} />
      <div className="ev-body">
        <p className="genre">{capitalize(e.category)} · {e.city}</p>
        <h3><Link to={'/events/' + e.id}>{title}</Link><Icon name="arrow" /></h3>
        {e.artist && <p className="ev-artist">{e.artist}</p>}
        <p className="ev-meta"><Icon name="pin" size={14} />{e.venueName}</p>
        <p className="ev-meta"><Icon name="calendar" size={14} />{formatSaleTime(e.startsAt, e.zoneId)}</p>
      </div>
      <div className="ev-foot-row">
        <span>from <b>{formatInr(e.minPriceInr)}</b></span>
        <span>{past ? 'Past event' : upcoming ? 'Opens ' + Number(opens.day) + ' ' + opens.month : seatsLeftText(e.seatsLeft)}</span>
      </div>
    </li>
  )
}
