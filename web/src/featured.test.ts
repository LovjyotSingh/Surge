import { describe, expect, it } from 'vitest'
import type { CatalogEvent } from './api/types'
import { pickFeatured } from './featured'

const NOW = Date.parse('2026-12-02T12:00:00Z')
const HOUR = 3_600_000

function ev(id: number, over: Partial<CatalogEvent> = {}): CatalogEvent {
  return {
    id,
    title: `Event ${id}`,
    artist: null,
    category: 'concert',
    venueName: 'Hall',
    city: 'Delhi',
    zoneId: 'Asia/Kolkata',
    startsAt: '2026-12-20T14:00:00Z',
    saleOpensAt: new Date(NOW - HOUR).toISOString(),
    minPriceInr: 1499,
    maxPriceInr: 4999,
    totalSeats: 100,
    seatsLeft: 100,
    description: null,
    ...over,
  }
}

describe('pickFeatured', () => {
  it('prefers a sale opening within two days, soonest first', () => {
    const events = [
      ev(1, { totalSeats: 500, seatsLeft: 500 }),
      ev(2, { saleOpensAt: new Date(NOW + 30 * HOUR).toISOString() }),
      ev(3, { saleOpensAt: new Date(NOW + 2 * HOUR).toISOString() }),
    ]
    expect(pickFeatured(events, NOW)?.id).toBe(3)
  })

  it('otherwise takes the biggest sale on now, skipping sold-out ones', () => {
    const events = [
      ev(1, { totalSeats: 500, seatsLeft: 0 }),
      ev(2, { totalSeats: 200, seatsLeft: 10 }),
      ev(3, { totalSeats: 100 }),
      ev(4, { saleOpensAt: new Date(NOW + 72 * HOUR).toISOString(), totalSeats: 900, seatsLeft: 900 }),
    ]
    expect(pickFeatured(events, NOW)?.id).toBe(2)
  })

  it('falls back to the next sale, then to anything, then to nothing', () => {
    expect(pickFeatured([ev(1, { saleOpensAt: new Date(NOW + 72 * HOUR).toISOString() })], NOW)?.id).toBe(1)
    expect(pickFeatured([ev(1, { seatsLeft: 0 })], NOW)?.id).toBe(1)
    expect(pickFeatured([], NOW)).toBeNull()
  })
})
