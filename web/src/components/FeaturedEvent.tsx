import { Link } from 'react-router'
import type { CatalogEvent } from '../api/types'
import { cssVars } from '../cssVars'
import { COUNTDOWN_WINDOW_MS } from '../featured'
import { formatPriceRange, formatSaleTime, seatsLeftText } from '../format'
import Countdown from './Countdown'

/**
 * One dot per seat (50 to a row), lit while the seat is still for sale. The lit share is rounded to whole columns so a
 * dot is never half lit.
 */
function SeatDots({ total, left }: { total: number; left: number }) {
  const cols = Math.max(1, Math.min(50, total))
  const rows = Math.max(1, Math.ceil(total / cols))
  const litCols = total > 0 ? Math.round((Math.max(0, left) / total) * cols) : 0
  return (
    <div
      className="seat-dots"
      aria-hidden="true"
      style={cssVars({ '--cols': cols, '--rows': rows, '--lit': `${(litCols / cols) * 100}%` })}
    />
  )
}

interface Props {
  event: CatalogEvent
  now: number
  /** The countdown reached zero: the sale is open. */
  onOpen: () => void
}

export default function FeaturedEvent({ event: e, now, onOpen }: Props) {
  const opensAt = Date.parse(e.saleOpensAt)
  const upcoming = opensAt > now
  const sold = Math.max(0, e.totalSeats - e.seatsLeft)
  const href = `/events/${e.id}`

  return (
    <section className="hero glow" aria-labelledby="featured-title">
      <div className="hero-grid">
        <div className="hero-copy">
          <p className="hero-badge">
            <span className={upcoming ? 'dot soon' : 'dot'} aria-hidden="true" />
            <b>Flash sale</b> {upcoming ? 'opens soon' : 'on sale now'}
          </p>
          <h2 id="featured-title" className="hero-title">
            <Link to={href}>{e.title}</Link>
          </h2>
          <p className="hero-sub">
            {e.artist ? (
              <>
                {e.artist} <span className="serif">live</span> at {e.venueName}
              </>
            ) : (
              e.venueName
            )}
          </p>
          <dl className="facts">
            <div>
              <dt>When</dt>
              <dd>{formatSaleTime(e.startsAt, e.zoneId)}</dd>
            </div>
            <div>
              <dt>Where</dt>
              <dd>{e.city}</dd>
            </div>
            <div>
              <dt>Tickets</dt>
              <dd>{formatPriceRange(e.minPriceInr, e.maxPriceInr)}</dd>
            </div>
          </dl>
          <div className="hero-actions">
            <Link to={href} className="btn-solid">
              {upcoming ? 'See the seat map' : 'Choose your seats'}
              <span className="arrow" aria-hidden="true">
                →
              </span>
            </Link>
          </div>
        </div>

        <div className="hero-panel">
          {upcoming && opensAt - now <= COUNTDOWN_WINDOW_MS ? (
            <div className="hero-count">
              <p className="label">Sale opens in</p>
              <Countdown target={e.saleOpensAt} onDone={onOpen} />
            </div>
          ) : upcoming ? (
            <div>
              <p className="label">Sale opens</p>
              <p className="hero-big">
                <span>{formatSaleTime(e.saleOpensAt, e.zoneId)}</span>
              </p>
            </div>
          ) : (
            <div>
              <p className="label">Seats left</p>
              <p className="hero-big">
                <b>{e.seatsLeft}</b>
                <span className="sr-only"> </span>
                <span>of {e.totalSeats}</span>
              </p>
            </div>
          )}
          <SeatDots total={e.totalSeats} left={e.seatsLeft} />
          <p className="hero-panel-foot">
            <span>{sold} sold</span>
            <span className="sr-only">, </span>
            <span>{seatsLeftText(e.seatsLeft)}</span>
          </p>
        </div>
      </div>
    </section>
  )
}
