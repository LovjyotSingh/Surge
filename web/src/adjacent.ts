import type { SeatView, Tier } from './api/types'

/** Prefer the cheapest contiguous block, then the most central, then the earlier row. */
export function adjacent(seats: SeatView[], count: number, tier?: Tier): SeatView[] {
  if (!Number.isInteger(count) || count < 1 || count > 8) return []
  const rows = new Map<string, SeatView[]>()
  for (const seat of seats) {
    const row = rows.get(seat.rowLabel)
    if (row) row.push(seat)
    else rows.set(seat.rowLabel, [seat])
  }
  let result: SeatView[] = []
  let bestPrice = Infinity
  let bestDistance = Infinity
  for (const row of rows.values()) {
    row.sort((a, b) => a.number - b.number)
    const center = (row[0].number + row[row.length - 1].number) / 2
    for (let i = 0; i <= row.length - count; i++) {
      const first = row[i]
      if (tier && first.tier !== tier) continue
      const block = row.slice(i, i + count)
      if (!block.every((s, j) => s.state === 'AVAILABLE' && s.tier === first.tier && s.number === first.number + j)) continue
      const price = block.reduce((sum, seat) => sum + seat.basePriceInr, 0)
      const distance = Math.abs(first.number + (count - 1) / 2 - center)
      if (price < bestPrice || (price === bestPrice && distance < bestDistance)) {
        result = block
        bestPrice = price
        bestDistance = distance
      }
    }
  }
  return result
}
