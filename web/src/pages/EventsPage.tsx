import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '../api/client'
import type { CatalogPage } from '../api/types'
import EventCard from '../components/EventCard'
import FeaturedEvent from '../components/FeaturedEvent'
import Icon from '../components/Icons'
import { useSaved } from '../saved'
import { hasWideArt } from '../artwork'
import { pickFeatured } from '../featured'
import { capitalize, GENERIC_ERROR } from '../format'

export default function EventsPage({ saved = false }: { saved?: boolean }) {
  const [page, setPage] = useState<CatalogPage | null>(null)
  const [error, setError] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [params, setParams] = useSearchParams()
  const category = params.get('category') || ''
  const city = params.get('location') || ''
  const showPast = params.get('when') === 'past'
  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value)
      else next.delete(key)
    }
    setParams(next, { replace: true, preventScrollReset: true })
  }
  const { ids } = useSaved()

  useEffect(() => {
    let cancelled = false
    api.catalogEvents().then((p) => {
      if (!cancelled) setPage(p)
    }).catch(() => {
      if (!cancelled) setError(true)
    })
    return () => { cancelled = true }
  }, [])

  const events = page?.content ?? []
  const future = events.filter((e) => Date.parse(e.startsAt) >= now)
  const primary = pickFeatured(future.length ? future : events, now)
  const shows = primary ? [primary, ...future
    .filter((e) => e.id !== primary.id && e.seatsLeft > 0)
    .sort((a, b) => Number(hasWideArt(b)) - Number(hasWideArt(a))).slice(0, 3)] : []
  const categories = [...new Set(events.map((e) => e.category))]
  const cities = [...new Set(events.map((e) => e.city))]
  const archive = showPast || future.length === 0
  const pool = saved ? events.filter((e) => ids.includes(e.id)) :
    archive ? events.filter((e) => Date.parse(e.startsAt) < now) : future
  const filtered = pool.filter((e) => (!category || e.category === category) && (!city || e.city === city))

  return (
    <main className="catalog" id="content">
      {error && <p role="alert" className="notice error">{GENERIC_ERROR} <button type="button" onClick={() => window.location.reload()}>Retry</button></p>}
      {!error && !page && <>
        <p className="sr-only" role="status">Loading…</p>
        {!saved && <div className="skeleton hero-skel" aria-hidden="true" />}
      </>}
      {!saved && primary && <FeaturedEvent key={primary.id} shows={shows} now={now} onOpen={() => setNow(Date.now())} />}
      {page && <section className="page listings" aria-labelledby="all-events">
        <div className="listing-head">
          <h2 id="all-events">{saved ? 'Saved events' : archive ? 'Past events' : 'Explore events'}</h2>
          <div className="filter-row">
            <div className="categories" role="group" aria-label="Event category">
              {['', ...categories].map((c) => (
                <button type="button" key={c} aria-pressed={category === c} onClick={() => update({ category: c })}>
                  {c === 'concert' ? 'Concerts' : capitalize(c) || 'All'}
                </button>
              ))}
            </div>
            <label className="city-select">
              <Icon name="pin" size={16} />
              <select value={city} aria-label="Filter by location" onChange={(e) => update({ location: e.target.value })}>
                <option value="">All location</option>
                {cities.map((c) => <option key={c}>{c}</option>)}
              </select>
              <Icon name="down" size={14} />
            </label>
          </div>
        </div>
        {filtered.length === 0 && <p className="empty">
          {!events.length ? 'No events yet.' : saved && !pool.length
            ? <>Tap the heart on a show to save it here. <Link to="/">Explore events</Link></>
            : <>No events match these filters.{' '}
              <button type="button" onClick={() => update({ category: '', location: '' })}>Clear filters</button>
            </>}
        </p>}
        <p className="sr-only" role="status">{filtered.length} matching events</p>
        <ul className="cards">{filtered.map((e) => <EventCard key={e.id} event={e} />)}</ul>
        {!saved && future.length > 0 && future.length < events.length && <div className="more">
          <button type="button" onClick={() => {
            update({ when: showPast ? '' : 'past' })
            document.getElementById('all-events')?.scrollIntoView?.({ block: 'start' })
          }}>{archive ? 'Show upcoming events' : 'View past events'}</button>
        </div>}
        {page.totalElements > page.content.length && <p className="more">
          Showing {page.content.length} of {page.totalElements} — <Link to="/search">search</Link> for the rest.
        </p>}
      </section>}
    </main>
  )
}
