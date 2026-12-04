import { useEffect, useState } from 'react'
import { Navigate, useParams } from 'react-router'
import { api } from '../api/client'
import type { CatalogEvent, OrderResponse } from '../api/types'
import { useAuth } from '../auth/context'
import { loginPath } from '../auth/redirect'
import TicketLink from '../components/TicketLink'
import { capitalize, formatInr, formatSaleTime, placeText } from '../format'

type Details =
  | { status: 'loading' }
  | { status: 'ok'; order: OrderResponse; event: CatalogEvent | null }
  | { status: 'unavailable' }

/** Where the ticket e-mail points: `/tickets/<orderId>`. */
export default function TicketPage() {
  const raw = useParams().orderId ?? ''
  const { user } = useAuth()
  const orderId = Number(raw)
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(orderId)) {
    return (
      <main className="page">
        <p className="empty">Ticket not found.</p>
      </main>
    )
  }
  if (!user) return <Navigate to={loginPath(`/tickets/${orderId}`)} replace />
  return <TicketView key={`${orderId}:${user.id}`} orderId={orderId} />
}

/**
 * The ticket as a stub: what was bought (the order, and the event from the catalog) on the left, the PDF with the QR
 * code on the right. The PDF link does not wait for the details: it is the part that matters at the gate.
 */
function TicketView({ orderId }: { orderId: number }) {
  const [details, setDetails] = useState<Details>({ status: 'loading' })

  useEffect(() => {
    let cancelled = false
    api
      .order(orderId)
      .then(async (order) => {
        const event = await api.catalogEvent(order.eventId).catch(() => null)
        if (!cancelled) setDetails({ status: 'ok', order, event })
      })
      .catch(() => {
        if (!cancelled) setDetails({ status: 'unavailable' })
      })
    return () => {
      cancelled = true
    }
  }, [orderId])

  return (
    <main className="page">
      <header className="page-head">
        <p className="eyebrow">Order #{orderId}</p>
        <h2>
          Your <span className="serif">ticket</span>
        </h2>
      </header>

      <article className="ticket glow" aria-label={`Ticket for order ${orderId}`}>
        <div className="ticket-main">
          {details.status === 'ok' ? (
            <OrderDetails order={details.order} event={details.event} />
          ) : details.status === 'loading' ? (
            <>
              <p className="sr-only">Loading the order…</p>
              <div className="skeleton ticket-skel" aria-hidden="true" />
              <div className="skeleton ticket-skel" aria-hidden="true" />
              <div className="skeleton ticket-skel" aria-hidden="true" />
            </>
          ) : (
            <>
              <p className="eyebrow">Surge ticket</p>
              <h3>Order #{orderId}</h3>
              <p className="lead">The order details can't be shown right now. The ticket itself is still yours.</p>
            </>
          )}
        </div>

        <aside className="ticket-stub" aria-label="Ticket PDF">
          <p className="label">Order</p>
          <p className="order-no">#{orderId}</p>
          <TicketLink orderId={orderId} />
          <p className="fine">The PDF carries your signed QR code for entry. The same ticket is in your email.</p>
        </aside>
      </article>
    </main>
  )
}

function OrderDetails({ order, event }: { order: OrderResponse; event: CatalogEvent | null }) {
  const seats = order.lines.map((l) => `${l.rowLabel}${l.number}`)
  return (
    <>
      <div className="panel-head">
        <p className="eyebrow">{seats.length > 0 ? `Surge · admit ${seats.length}` : 'Surge ticket'}</p>
        <span className="pill pass">{capitalize(order.status.toLowerCase())}</span>
      </div>
      <h3>{event?.title ?? `Event ${order.eventId}`}</h3>
      {event?.artist && <p className="lead">{event.artist}</p>}
      <dl className="facts">
        <div>
          <dt>Venue</dt>
          <dd>{event ? placeText(event.venueName, event.city) : '—'}</dd>
        </div>
        <div>
          <dt>When</dt>
          <dd>{event ? formatSaleTime(event.startsAt, event.zoneId) : '—'}</dd>
        </div>
        <div>
          <dt>Seats</dt>
          <dd>{seats.length > 0 ? seats.join(', ') : '—'}</dd>
        </div>
        <div>
          <dt>Paid</dt>
          <dd>{formatInr(order.totalInr)}</dd>
        </div>
      </dl>
    </>
  )
}
