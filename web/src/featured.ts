import type { CatalogEvent } from './api/types'

/** A sale this close shows a live countdown; further out, the opening time. */
export const COUNTDOWN_WINDOW_MS = 48 * 3600 * 1000

/**
 * The event to put first: a sale opening within two days (soonest first), else the biggest sale on now, else the
 * soonest sale still to open.
 */
export function pickFeatured(events: CatalogEvent[], now: number): CatalogEvent | null {
  const forSale = events.filter((e) => e.seatsLeft > 0)
  const opensAt = (e: CatalogEvent) => Date.parse(e.saleOpensAt)
  const upcoming = forSale.filter((e) => opensAt(e) > now).sort((a, b) => opensAt(a) - opensAt(b))
  const soon = upcoming.find((e) => opensAt(e) - now <= COUNTDOWN_WINDOW_MS)
  if (soon) return soon
  const live = forSale.filter((e) => opensAt(e) <= now).sort((a, b) => b.totalSeats - a.totalSeats)
  return live[0] ?? upcoming[0] ?? events[0] ?? null
}
