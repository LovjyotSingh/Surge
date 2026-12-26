import { expect, it } from 'vitest'
import type { SeatView } from './api/types'
import { adjacent } from './adjacent'

const row: SeatView[] = Array.from({length: 10}, (_, i) => ({
  id: i+1, rowLabel: 'A', number: i+1, state: 'AVAILABLE', tier: 'GOLD', basePriceInr: 2999,
}))

it('finds the most central equal-price seats and leaves service ordering intact', () => {
  const shuffled = [...row].reverse()
  expect(adjacent(shuffled, 2).map((s) => s.number)).toEqual([5, 6])
  expect(shuffled[0].number).toBe(10)
  expect(adjacent(row, 9)).toEqual([])
})
it('respects price, specific tiers, gaps and the latest seat states', () => {
  const cheap = row.slice(0, 2).map((s) => ({ ...s, id: s.id + 10, rowLabel: 'C', basePriceInr: 1499, tier: 'SILVER' as const }))
  expect(adjacent([...row, ...cheap], 2)).toEqual(cheap)
  expect(adjacent([...row, ...cheap], 2, 'GOLD')).toEqual(row.slice(4, 6))
  expect(adjacent([row[0],row[2]], 2)).toEqual([])
  for (const state of ['HELD','SOLD'] as const) {
    expect(adjacent([row[0],{...row[1],state},row[2]], 2)).toEqual([])
  }
  expect(adjacent([row[0],{ ...row[1], rowLabel: 'B' }],2)).toEqual([])
  expect(adjacent([row[0],{ ...row[1], tier: 'SILVER' }],2)).toEqual([])
})
