import type { CatalogEvent } from './api/types'

// Artwork for the local catalog. Unknown shows can use a category image without an external request.
const covers: Record<number, number | string> = {
  1: 'neon', 2: 2, 3: 3, 4: 1, 5: 4, 6: 5, 7: 6, 8: 7, 9: 8, 10: 'standup',
  11: 9, 12: 11, 13: 'punjabi', 14: 13, 15: 5, 16: 'rock', 17: 15, 18: 16, 19: 4,
  20: 20, 21: 19, 22: 21, 23: 11, 24: 17, 25: 6, 26: 4, 27: 5, 28: 18, 29: 22, 30: 13,
}
export function hasWideArt(e: Pick<CatalogEvent, 'id'>) {
  return typeof covers[e.id] === 'string'
}
export function artwork(e: Pick<CatalogEvent, 'id' | 'category'>) {
  const fallback = e.category === 'comedy' ? 5 : e.category === 'theatre' ? 16 : 17
  return '/shows/' + (covers[e.id] ?? fallback) + '.webp'
}

export function showTitle(title: string) {
  return title.replace(/\s+— Flash Sale$/i, '')
}

const thumbnails: Record<number, number> = { 10: 10, 13: 12, 16: 14 }
export function poster(e: CatalogEvent) {
  return thumbnails[e.id] ? '/shows/' + thumbnails[e.id] + '.webp' : artwork(e)
}
