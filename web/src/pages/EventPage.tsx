import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { retryWhileBusy } from '../api/busyRetry'
import { ApiError, api } from '../api/client'
import type { CatalogEvent, EventDetail, HoldResponse, OrderResponse, SeatStateChange } from '../api/types'
import { useAuth } from '../auth/context'
import { loginPath, verifyPath } from '../auth/redirect'
import Countdown from '../components/Countdown'
import { campaign } from '../artwork'
import SeatMap from '../components/SeatMap'
import TicketPreview from '../components/TicketPreview'
import TicketLink from '../components/TicketLink'
import { cssVars } from '../cssVars'
import { GENERIC_ERROR, capitalize, formatInr, formatPriceRange, formatSaleTime, placeText } from '../format'
import useSeatStream from '../hooks/useSeatStream'

const MAX_SEATS = 8

type Notice = { kind: 'error' | 'info'; text: string; link?: { to: string; label: string } }

function slugOf(err: ApiError): string {
  return err.problem.type.split('/').pop() ?? ''
}

function describe(err: unknown, eventId?: number): Notice {
  if (err instanceof ApiError) {
    const slug = slugOf(err)
    if (slug === 'email-unverified') {
      return {
        kind: 'error',
        text: 'Verify your email before holding seats: enter the 6-digit code we emailed you.',
        link: { to: verifyPath(eventId === undefined ? '/' : `/events/${eventId}`), label: 'Verify your email' },
      }
    }
    if (slug === 'too-many-holds') {
      return {
        kind: 'error',
        text: 'You are already holding seats for other events. Buy them or let a hold expire, then try again.',
      }
    }
    if (err.status === 402) {
      return { kind: 'error', text: 'Payment failed — your seats are still held. Try again.' }
    }
    if (err.status === 429) {
      return { kind: 'error', text: `Slow down — try again in ${err.retryAfterSeconds ?? 1}s.` }
    }
    if (slug === 'service-busy' || slug === 'auth-unavailable') {
      // Only after retryWhileBusy has already retried a few times.
      return { kind: 'error', text: 'Surge is very busy right now — try again in a moment.' }
    }
    if (slug === 'seat-taken') {
      return { kind: 'error', text: 'Sorry, someone else got seat(s) first.' }
    }
    if (slug === 'sale-not-open') {
      return { kind: 'error', text: "Sales haven't opened yet." }
    }
    if (slug === 'hold-exists') {
      return { kind: 'error', text: 'You already hold seats for this event.' }
    }
    if (slug === 'hold-not-found') {
      return { kind: 'error', text: 'Your hold expired. Pick seats again.' }
    }
  }
  return { kind: 'error', text: GENERIC_ERROR }
}

export default function EventPage() {
  const raw = useParams().id ?? ''
  const { user } = useAuth()
  const eventId = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(eventId)) {
    return (
      <main className="page">
        <p className="empty">Event not found.</p>
      </main>
    )
  }
  // Keyed on the user too: logging out (or in as someone else) drops holds, orders and the ticket link.
  return <EventView key={`${eventId}:${user?.id ?? ''}`} eventId={eventId} />
}

/** The seat map is the booking service's; title and venue come from the catalog (the map's own copy is the fallback). */
function fetchEvent(eventId: number): Promise<[EventDetail, CatalogEvent | null]> {
  return Promise.all([api.event(eventId), api.catalogEvent(eventId).catch(() => null)])
}

function EventView({ eventId }: { eventId: number }) {
  const { user } = useAuth()
  const navigate = useNavigate()
  const [event, setEvent] = useState<EventDetail | null>(null)
  const [catalog, setCatalog] = useState<CatalogEvent | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saleOpen, setSaleOpen] = useState(false)
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set())
  const [hold, setHold] = useState<HoldResponse | null>(null)
  // How long the hold had left when it arrived: the bar's meter drains over exactly this.
  const [holdMs, setHoldMs] = useState(0)
  const [order, setOrder] = useState<OrderResponse | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [busy, setBusy] = useState(false)
  const idempotencyKey = useRef<string | null>(null)

  const load = useCallback(
    () =>
      fetchEvent(eventId)
        .then(([e, c]) => {
          setEvent(e)
          setCatalog((prev) => c ?? prev)
          setSaleOpen(new Date(e.saleOpensAt).getTime() <= Date.now())
          setLoadFailed(false)
        })
        .catch(() => setLoadFailed(true)),
    [eventId],
  )

  useEffect(() => {
    let cancelled = false
    fetchEvent(eventId)
      .then(([e, c]) => {
        if (cancelled) return
        setEvent(e)
        setCatalog(c)
        setSaleOpen(new Date(e.saleOpensAt).getTime() <= Date.now())
        setLoadFailed(false)
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true)
      })
    return () => {
      cancelled = true
    }
  }, [eventId])

  const onStream = useCallback(
    (change: SeatStateChange) => {
      if (change.eventId !== eventId) return
      const ids = new Set(change.seatIds)
      setEvent((prev) =>
        prev
          ? {
              ...prev,
              seats: prev.seats.map((s) => (ids.has(s.id) ? { ...s, state: change.state } : s)),
            }
          : prev,
      )
      if (change.state !== 'AVAILABLE') {
        const own = new Set(hold?.seatIds ?? [])
        setSelected((prev) => {
          const next = new Set([...prev].filter((id) => !ids.has(id) || own.has(id)))
          return next.size === prev.size ? prev : next
        })
      }
    },
    [eventId, hold],
  )
  // A stream that opens again after a failure reloads the seat states it may have missed.
  useSeatStream(eventId, onStream, load)

  const toggle = useCallback((id: number) => {
    if (hold || order || busy) return
    setSelected((prev) => {
      const next = new Set(prev)
      if (!next.delete(id)) next.add(id)
      return next
    })
  }, [hold, order, busy])

  // A busy service (503 service-busy) is retried by retryWhileBusy; meanwhile the user sees why nothing happened yet.
  const showBusy = () => setNotice({ kind: 'info', text: 'Busy, retrying…' })

  const doHold = async () => {
    if (!user) {
      navigate(loginPath(`/events/${eventId}`))
      return
    }
    setBusy(true)
    setNotice(null)
    try {
      const seatIds = [...selected]
      const res = await retryWhileBusy(() => api.hold(eventId, seatIds), showBusy)
      setNotice(null)
      idempotencyKey.current = crypto.randomUUID()
      setHold(res)
      setHoldMs(Math.max(0, new Date(res.expiresAt).getTime() - Date.now()))
      setSelected(new Set(res.seatIds))
    } catch (err) {
      setNotice(describe(err, eventId))
      if (err instanceof ApiError) {
        const slug = slugOf(err)
        if (slug === 'seat-taken') setSelected(new Set())
        if (slug === 'seat-taken' || slug === 'sale-not-open') await load()
      }
    } finally {
      setBusy(false)
    }
  }

  const doPay = async () => {
    if (!hold || !idempotencyKey.current) return
    setBusy(true)
    setNotice(null)
    try {
      const holdId = hold.holdId
      const key = idempotencyKey.current
      const res = await retryWhileBusy(() => api.checkout(holdId, key), showBusy)
      setNotice(null)
      setOrder(res)
      setHold(null)
      setSelected(new Set())
    } catch (err) {
      setNotice(describe(err))
      // A declined payment (or a key the server says was already used) is a finished attempt: the next try needs a new key.
      if (err instanceof ApiError && (err.status === 402 || slugOf(err) === 'idempotency-key-reused')) {
        idempotencyKey.current = crypto.randomUUID()
      }
      // The hold is gone: it expired, or another order got the seats (the server released the hold).
      if (err instanceof ApiError && ['hold-not-found', 'seat-taken'].includes(slugOf(err))) {
        setHold(null)
        setSelected(new Set())
        await load()
      }
    } finally {
      setBusy(false)
    }
  }

  const onHoldExpired = () => {
    setHold(null)
    setSelected(new Set())
    setNotice({ kind: 'info', text: 'Your hold expired. Pick seats again.' })
    void load()
  }

  if (loadFailed && !event) {
    return (
      <main className="page">
        <p role="alert" className="notice error">
          {GENERIC_ERROR}
        </p>
      </main>
    )
  }
  if (!event) {
    return (
      <main className="page">
        <p className="muted">Loading…</p>
      </main>
    )
  }

  const seatsLeft = event.seats.filter((s) => s.state === 'AVAILABLE').length
  const chosen = event.seats.filter((s) => selected.has(s.id))
  const estimate = chosen.reduce((sum, s) => sum + s.basePriceInr, 0)

  return (
    <main className="page venue" id="content">
      {catalog && <div className="venue-backdrop" aria-hidden="true">
        <img src={campaign(catalog)} alt="" />
      </div>}
      <Link to="/" className="back">
        <span aria-hidden="true">←</span> All events
      </Link>
      <header className="ev-head">
        {catalog && <TicketPreview event={catalog} chosen={chosen} />}
        {catalog && (
          <p className="label">
            {capitalize(catalog.category)} · {catalog.artist || catalog.city}
          </p>
        )}
        <h2>{catalog?.title ?? event.title}</h2>
        <p className="ev-where">{catalog ? placeText(catalog.venueName, catalog.city) : event.venueName}</p>
        <dl className="facts">
          {catalog && (
            <div>
              <dt>Starts</dt>
              <dd>{formatSaleTime(catalog.startsAt, catalog.zoneId)}</dd>
            </div>
          )}
          <div>
            <dt>{saleOpen ? 'Sale opened' : 'Sale opens'}</dt>
            <dd>{formatSaleTime(event.saleOpensAt, event.zoneId)}</dd>
          </div>
          <div>
            <dt>Seats left</dt>
            <dd>
              {seatsLeft} of {event.seats.length}
            </dd>
          </div>
          {catalog && (
            <div>
              <dt>Prices</dt>
              <dd>{formatPriceRange(catalog.minPriceInr, catalog.maxPriceInr)}</dd>
            </div>
          )}
        </dl>
      </header>

      {!saleOpen && (
        <p className="banner">
          Sale opens in <Countdown target={event.saleOpensAt} onDone={() => setSaleOpen(true)} />
        </p>
      )}

      <SeatMap seats={event.seats} selected={selected} onToggle={toggle} maxSelect={MAX_SEATS}
        tools={{ locked: Boolean(hold || order || busy), change: setSelected, image: catalog ? campaign(catalog) : undefined }} />

      <section className="booking" aria-label="Booking">
        {hold && (
          <div className="hold-meter" aria-hidden="true">
            <i style={cssVars({ '--hold-ms': `${holdMs}ms` })} />
          </div>
        )}
        {notice && (
          <p role={notice.kind === 'error' ? 'alert' : 'status'} className={`notice ${notice.kind}`}>
            {notice.text}
            {notice.link && (
              <>
                {' '}
                <Link to={notice.link.to}>{notice.link.label}</Link>
              </>
            )}
          </p>
        )}

        {order ? (
          <div className="booked">
            <div className="booked-status">
              <p role="status" className="notice success">
                Booked! Order #{order.orderId} — {formatInr(order.totalInr)}
              </p>
            </div>
            <div className="booked-actions">
              <TicketLink orderId={order.orderId} />
              <Link to={`/tickets/${order.orderId}`} className="btn btn-sm">
                View ticket
              </Link>
            </div>
          </div>
        ) : (
          <div className="booking-row">
            <div className="booking-seats">
              <p className="label">
                {hold ? 'Held for you' : chosen.length ? `${chosen.length} of ${MAX_SEATS} seats` : 'Your seats'}
              </p>
              {chosen.length > 0 ? (
                <ul className="seat-chips" aria-label="Selected seats" aria-live="polite">
                  {chosen.map((s) => (
                    <li key={s.id} className={`seat-chip tier-${s.tier.toLowerCase()}`}>
                      {s.rowLabel}
                      {s.number}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="hint">Pick seats on the map.</p>
              )}
            </div>
            <div className="booking-total">
              <span className="label">{hold ? 'Price locked' : 'Estimate'}</span>
              <span className="sr-only">: </span>
              <b>{formatInr(hold ? hold.quotedTotalInr : estimate)}</b>
            </div>
            <div className="booking-action">
              {!hold && selected.size === 0 && (
                <a href="#seat-map" className="btn-solid jump-map">Choose seats ↓</a>
              )}
              {hold ? (
                <>
                  <p className="hold-line">
                    Seats held for you <Countdown target={hold.expiresAt} onDone={onHoldExpired} />
                  </p>
                  <button type="button" className="primary" disabled={busy} onClick={doPay}>
                    Pay {formatInr(hold.quotedTotalInr)}
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="primary"
                  disabled={!saleOpen || selected.size === 0 || busy}
                  onClick={doHold}
                >
                  {selected.size ? 'Hold ' + selected.size + (selected.size === 1 ? ' seat' : ' seats') : 'Hold seats'}
                </button>
              )}
            </div>
          </div>
        )}
      </section>
    </main>
  )
}
