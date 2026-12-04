import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { api } from '../api/client'
import type { CatalogPage } from '../api/types'
import EventCard from '../components/EventCard'
import FeaturedEvent from '../components/FeaturedEvent'
import { pickFeatured } from '../featured'
import { GENERIC_ERROR } from '../format'

const listFormat = new Intl.ListFormat('en', { style: 'long', type: 'conjunction' })

export default function EventsPage() {
  const [page, setPage] = useState<CatalogPage | null>(null)
  const [error, setError] = useState(false)
  // When the page last looked at the clock: the featured sale's countdown moves it on when the sale opens.
  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    let cancelled = false
    api
      .catalogEvents()
      .then((p) => {
        if (!cancelled) setPage(p)
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [])

  const events = page?.content ?? []
  const featured = pickFeatured(events, now)
  const rest = featured ? events.filter((e) => e.id !== featured.id) : events
  const cities = [...new Set(events.map((e) => e.city))]

  return (
    <main className="page">
      {error && (
        <p role="alert" className="notice error">
          {GENERIC_ERROR}
        </p>
      )}
      {!error && page === null && (
        <>
          <p className="sr-only" role="status">
            Loading…
          </p>
          <div className="skeleton hero-skel" aria-hidden="true" />
          <div className="cards" aria-hidden="true">
            <div className="skeleton card-skel" />
            <div className="skeleton card-skel" />
            <div className="skeleton card-skel" />
          </div>
        </>
      )}

      {featured && <FeaturedEvent event={featured} now={now} onOpen={() => setNow(Date.now())} />}

      {page && (
        <section aria-labelledby="all-events">
          <div className="section-head">
            <h2 id="all-events">
              {featured ? 'More ' : 'All '}
              <span className="serif">events</span>
            </h2>
            {events.length > 0 && (
              <p>
                {page.totalElements} {page.totalElements === 1 ? 'event' : 'events'} in {listFormat.format(cities)}
              </p>
            )}
          </div>
          {events.length === 0 && <p className="empty">No events yet.</p>}
          <ul className="cards">
            {rest.map((e) => (
              <EventCard key={e.id} event={e} />
            ))}
          </ul>
          {page.totalElements > page.content.length && (
            <p className="more">
              Showing {page.content.length} of {page.totalElements} — <Link to="/search">search</Link> for the rest.
            </p>
          )}
        </section>
      )}
    </main>
  )
}
