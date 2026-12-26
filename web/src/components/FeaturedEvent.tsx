import { useRef, useState } from 'react'
import { Link } from 'react-router'
import type { CatalogEvent } from '../api/types'
import { artwork, hasWideArt, poster, showTitle } from '../artwork'
import { COUNTDOWN_WINDOW_MS } from '../featured'
import { formatSaleTime, placeText, seatsLeftText } from '../format'
import Countdown from './Countdown'
import Icon from './Icons'
import { SaveButton } from './Saved'
import Stage from './Stage'

interface Props {
  shows: CatalogEvent[]
  now: number
  onOpen: () => void
}

export default function FeaturedEvent({ shows, now, onOpen }: Props) {
  const [index, setIndex] = useState(0)
  const gesture = useRef<{ x: number; y: number } | null>(null)
  const e = shows[index] ?? shows[0]
  const opensAt = Date.parse(e.saleOpensAt)
  const upcoming = opensAt > now && e.seatsLeft > 0
  const past = Date.parse(e.startsAt) < now
  const href = '/events/' + e.id
  const title = showTitle(e.title)
  const change = (by: number) => setIndex((i) => (i + by + shows.length) % shows.length)
  return (
    <section className="spotlight" aria-label="Featured events" aria-roledescription="carousel"
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
        if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
        event.preventDefault()
        change(event.key === 'ArrowRight' ? 1 : -1)
      }}
      onTouchStart={(event) => {
        const touch = event.touches[0]
        gesture.current = event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null
      }}
      onTouchCancel={() => { gesture.current = null }}
      onTouchEnd={(event) => {
        const start = gesture.current
        gesture.current = null
        if (!start || event.touches.length) return
        const touch = event.changedTouches[0]
        const dx = touch.clientX - start.x
        if (Math.abs(dx) > Math.max(48, Math.abs(touch.clientY - start.y) * 1.6)) change(dx < 0 ? 1 : -1)
      }}>
      <div className={hasWideArt(e) ? 'backdrop' : 'backdrop inset'} key={'photo-' + e.id}>
        <img src={artwork(e)} alt="" fetchPriority="high" width="1942" height="809" />
      </div>
      <Stage />
      <div className="spot-inner">
        <div aria-live="polite" aria-atomic="true">
          <div className="spot-copy" role="group" aria-roledescription="slide" aria-label={(index + 1) + ' of ' + shows.length}>
            <div className="kicker" key={e.id}>
              <Icon name="bolt" fill size={17} />
              {upcoming ? 'Coming soon' : past ? 'Featured show' : !e.seatsLeft ? 'Sold out' : 'Flash sale'}
              <span className="kicker-rule" /> {e.artist || e.category}
            </div>
            <h2 className={title.length > 22 ? 'spot-title long' : 'spot-title'}>
              <Link to={href}><span key={e.id}>{title}</span></Link>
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
                <span>{past ? 'Past event' : seatsLeftText(e.seatsLeft)}</span>
              </div>
            </div>
          </div>
        </div>
        {shows.length > 1 && <div className="carousel-controls">
          <div className="ticks" role="group" aria-label="Choose a featured show">
            {shows.map((show, i) => (
              <button type="button" key={show.id} aria-label={'Feature ' + showTitle(show.title)}
                title={showTitle(show.title)} aria-current={i === index ? 'true' : undefined} onClick={() => setIndex(i)}>
                <img src={poster(show)} alt="" width="86" height="56" fetchPriority="low" />
              </button>
            ))}
          </div>
          <button className="circle" aria-label="Previous event" type="button" onClick={() => change(-1)}><Icon name="back" /></button>
          <button className="circle" aria-label="Next event" type="button" onClick={() => change(1)}><Icon name="forward" /></button>
        </div>}
      </div>
    </section>
  )
}
