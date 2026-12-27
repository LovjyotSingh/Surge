import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { api } from '../api/client'
import type { CatalogPage } from '../api/types'
import TicketPair from '../components/TicketPair'
import ShowDates from '../components/ShowDates'
import EventCard from '../components/EventCard'
import FeaturedEvent from '../components/FeaturedEvent'
import Icon from '../components/Icons'
import { useSaved } from '../saved'
import { isPanorama } from '../artwork'
import { pickFeatured } from '../featured'
import { capitalize, GENERIC_ERROR, nightOf } from '../format'

export default function EventsPage({ saved = false }: { saved?: boolean }) {
  const [page, setPage] = useState<CatalogPage | null>(null)
  const [error, setError] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [params, setParams] = useSearchParams()
  const category = params.get('category') || ''
  const sortBy = params.get('order')
  const order = sortBy === 'price' || sortBy === 'seats' ? sortBy : ''
  const lineup = params.get('view') === 'lineup'
  const requestedDay = params.get('date') || ''
  const selected = /^\d{4}-\d{2}-\d{2}$/.test(requestedDay) && Number.isFinite(Date.parse(requestedDay)) ? requestedDay : ''
  const city = params.get('location') || ''
  const showPast = params.get('when') === 'past'
  const update = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params)
    if ('category' in changes || 'location' in changes || 'when' in changes) next.delete('date')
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
  // Lead the showcase with the Dubai poster. The grid still follows dates and availability.
  const spotlight = events.find(e => e.title === 'Dubai Comedy Festival Night' && e.city === 'Dubai')
  const primary = spotlight ?? pickFeatured(future.length ? future : events, now)
  const shows = primary ? [primary, ...future
    .filter((e) => e.id !== primary.id && e.seatsLeft > 0)
    .sort((a, b) => Number(isPanorama(b)) - Number(isPanorama(a))).slice(0, 3)] : []
  const categories = [...new Set(events.map((e) => e.category))]
  const cities = [...new Set(events.map((e) => e.city))]
  const archive = showPast || future.length === 0
  const pool = saved ? events.filter((e) => ids.includes(e.id)) :
    archive ? events.filter((e) => Date.parse(e.startsAt) < now) : future
  const matches = pool.filter((e) => (!category || e.category === category) && (!city || e.city === city))

  const dates = matches.map(nightOf)
  const filtered = matches.filter((_, i) => !selected || dates[i] === selected)

  if (page && saved && pool.length === 0) {
    return (
      <main className="empty-collection page-head" id="content">
        <TicketPair saved />
        <h2>Saved events</h2>
        <p>Tap the heart on a show to save it here.</p>
        <Link className="btn-solid" to="/">Explore events <Icon name="forward" /></Link>
      </main>
    )
  }

  // Sort the filtered copy only. The featured order and results from the API stay intact.
  filtered.sort((a, b) => {
    const difference = order === 'price' ? a.minPriceInr - b.minPriceInr :
      order === 'seats' ? b.seatsLeft - a.seatsLeft : 0
    return difference || Date.parse(a.startsAt) - Date.parse(b.startsAt)
  })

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
          <div className="listing-title">
            <h2 id="all-events">{saved ? 'Saved events' : archive ? 'Past events' : 'Explore events'}</h2>
            <div className="layout-picker" role="group" aria-label="Event layout">
              <button type="button" aria-label="Grid view" title="Grid view" aria-pressed={!lineup} onClick={() => update({ view: '' })}><Icon name="grid" size={17} /></button>
              <button type="button" aria-label="Lineup view" title="Lineup view" aria-pressed={lineup} onClick={() => update({ view: 'lineup' })}><Icon name="list" size={19} /></button>
            </div>
          </div>
          <div className="filter-row">
            <div className="categories" role="group" aria-label="Event category">
              {['', ...categories].map((c) => (
                <button type="button" key={c} aria-pressed={category === c} onClick={() => update({ category: c })}>
                  {(c === 'concert' || c === 'comedy' || c === 'sports' || c === 'theatre') && <Icon name={c} size={16} />}
                  {c === 'concert' ? 'Concerts' : capitalize(c) || 'All'}
                </button>
              ))}
            </div>
            <div className="pickers">
              <ShowDates dates={dates} selected={selected} choose={(date) => update({ date })} />
              <label className="city-select">
                <Icon name="pin" size={16} />
                <select value={city} aria-label="Filter by location" onChange={(e) => update({ location: e.target.value })}>
                  <option value="">All location</option>
                  {cities.map((c) => <option key={c}>{c}</option>)}
                </select>
                <Icon name="down" size={14} />
              </label>
              <label className="city-select">
                <Icon name="sort" size={16} />
                <select value={order} aria-label="Sort events" onChange={(e) => update({ order: e.target.value })}>
                  <option value="">By date</option>
                  <option value="price">Lowest price</option>
                  <option value="seats">Most seats</option>
                </select>
                <Icon name="down" size={14} />
              </label>
            </div>
          </div>
        </div>
        {selected && <button className="clear-night" type="button" onClick={() => update({ date: '' })}>Show all dates <Icon name="close" size={14} /></button>}
        {filtered.length === 0 && <p className="empty">
          {!events.length ? 'No events yet.'
            : <>No events match these filters.{' '}
              <button type="button" onClick={() => update({ category: '', location: '' })}>Clear filters</button>
            </>}
        </p>}
        <p className="sr-only" role="status">{filtered.length} matching events</p>
        <ul className={lineup ? 'cards lineup' : 'cards'}>{filtered.map((e) => <EventCard key={e.id} event={e} />)}</ul>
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
