import { describe, expect, it } from 'vitest'
import { capitalize, dateBadge, formatPriceRange, formatWait } from './format'

describe('dateBadge', () => {
  it('uses the event time zone', () => {
    // 20:00 UTC on 4 Dec is 01:30 on 5 Dec in Delhi
    expect(dateBadge('2026-12-04T20:00:00Z', 'Asia/Kolkata')).toEqual({ day: '05', month: 'Dec' })
    expect(dateBadge('2026-12-04T20:00:00Z', 'Asia/Dubai')).toEqual({ day: '05', month: 'Dec' })
    expect(dateBadge('2026-12-04T18:00:00Z', 'Asia/Dubai')).toEqual({ day: '04', month: 'Dec' })
  })

  it('falls back to UTC for an unknown zone', () => {
    expect(dateBadge('2026-12-04T20:00:00Z', 'Not/AZone')).toEqual({ day: '04', month: 'Dec' })
  })
})

describe('formatPriceRange', () => {
  it('shows a range, or one price when they match', () => {
    expect(formatPriceRange(1499, 4999)).toBe('₹1499 – ₹4999')
    expect(formatPriceRange(2000, 2000)).toBe('₹2000')
  })
})

it('capitalizes a category', () => {
  expect(capitalize('concert')).toBe('Concert')
  expect(capitalize('')).toBe('')
})

describe('formatWait', () => {
  it.each([
    [0, '0s'],
    [0.2, '1s'],
    [42, '42s'],
    [59, '59s'],
    [60, '1m'],
    [250, '4m 10s'],
    [3599, '59m 59s'],
    [3600, '1h'],
    [3660, '1h 1m'],
    [86_399, '23h 59m'],
    [86_400, '24h'],
  ])('%s seconds is "%s"', (seconds, text) => {
    expect(formatWait(seconds)).toBe(text)
  })
})
