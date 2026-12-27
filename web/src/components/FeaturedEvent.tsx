import { useState } from 'react'
import { Link } from 'react-router'
import type { CatalogEvent } from '../api/types'
import { campaign, showTitle } from '../artwork'
import { COUNTDOWN_WINDOW_MS } from '../featured'
import { formatSaleTime, placeText, seatsLeftText } from '../format'
import Countdown from './Countdown'
import Icon from './Icons'
import { SaveButton } from './Saved'
import ShowPoster from './ShowPoster'

function Headline({ title }: { title: string }) {
  if (title === 'Punjabi Pop Night') return (
    <><span className="headliner">Punjabi</span> <img className="paint" src="/posters/pop-night.webp" alt="Pop Night" width="1000" height="333" /></>
  )
  const split = title.match(/^(.+) (Festival Night|Festival|Showdown)$/)
  return (
    <span className="headline-text">
      {split ? <>{split[1]} <em>{split[2]}</em></> : title}
    </span>
  )
}

interface Props {
  shows: CatalogEvent[]
  now: number
  onOpen: () => void
}

export default function FeaturedEvent({ shows, now, onOpen }: Props) {
  const [selection, setSelection] = useState({ index: 0, direction: 1, flipped: false })
  const index = selection.index < shows.length ? selection.index : 0
  const e = shows[index]
  const opensAt = Date.parse(e.saleOpensAt)
  const past = Date.parse(e.startsAt) < now
  const upcoming = !past && opensAt > now && e.seatsLeft > 0
  const href = '/events/' + e.id
  const title = showTitle(e.title)
  const change = (by: number) => {
    if (by && shows.length > 1) {
      setSelection({ index: (index + by + shows.length) % shows.length, direction: Math.sign(by), flipped: false })
    }
  }
  return (
    <section className="spotlight" data-feature={e.id}
      data-direction={selection.direction} aria-label="Featured events" aria-roledescription="carousel"
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        change(event.key === 'ArrowRight' ? 1 : -1)
      }}>
      <ShowPoster event={e} onSlide={change} multiple={shows.length > 1}
        flipped={selection.flipped} onFlip={() => setSelection((s) => ({ ...s, flipped: !s.flipped }))} />
      <div className="spot-inner">
        <div className="spot-copy" aria-live="polite" aria-atomic="true">
          <div role="group" aria-roledescription="slide" aria-label={(index + 1) + ' of ' + shows.length}>
            <div className="kicker">
              <span className="sale-tag"><i aria-hidden="true" />
                {past ? 'Past event' : upcoming ? 'Coming soon' : !e.seatsLeft ? 'Sold out' : 'On sale'}
              </span>
              {e.artist || e.category}
            </div>
            <h2 className="spot-title" data-length={title.length > 24 ? 'long' : title.length > 18 ? 'medium' : 'short'}>
              <Link to={href} aria-label={title}>
                <span className="bill" key={e.id}>
                  <Headline title={title} />
                </span>
              </Link>
            </h2>
            <div className="spot-info">
              <span><Icon name="calendar" />{formatSaleTime(e.startsAt, e.zoneId)}</span>
              <span><Icon name="pin" />{placeText(e.venueName, e.city)}</span>
            </div>
            {upcoming && <p className="opens">
              {opensAt - now <= COUNTDOWN_WINDOW_MS
                ? <>Sale opens in <Countdown key={e.id} target={e.saleOpensAt} onDone={onOpen} /></>
                : 'Sale opens ' + formatSaleTime(e.saleOpensAt, e.zoneId)}
            </p>}
            <div className="spot-actions">
              <Link to={href} className="btn-solid">
                <Icon name="ticket" size={21} />
                {upcoming || past || !e.seatsLeft ? 'View seats' : 'Get tickets'}
              </Link>
              <SaveButton id={e.id} title={title} />
              <div className="spot-price">
                <span>From <b>₹{e.minPriceInr.toLocaleString('en-IN')}</b></span>
                {!past && <span>{seatsLeftText(e.seatsLeft)}</span>}
              </div>
            </div>
          </div>
        </div>
        {shows.length > 1 && <div className="carousel-controls">
          <button className="circle" aria-label="Previous event" type="button" onClick={() => change(-1)}><Icon name="back" /></button>
          <div className="ticks" role="group" aria-label="Choose a featured show">
            {shows.map((show, i) => (
              <button type="button" key={show.id} aria-label={'Feature ' + showTitle(show.title)}
                title={showTitle(show.title)} aria-current={i === index ? 'true' : undefined}
                onClick={() => change(i - index)}>
                <img src={campaign(show)} alt="" width="90" height="58" fetchPriority="low" />
              </button>
            ))}
          </div>
          <button className="circle" aria-label="Next event" type="button" onClick={() => change(1)}><Icon name="forward" /></button>
        </div>}
      </div>
    </section>
  )
}
