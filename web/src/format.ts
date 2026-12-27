import type { CatalogEvent } from './api/types'

// A night belongs to the calendar day at its venue, even for fans abroad.
const zones = new Map<string, Intl.DateTimeFormat>()
export function nightOf(event: CatalogEvent) {
  const zone = event.zoneId
  if (!zones.has(zone)) {
    try {
      zones.set(zone, new Intl.DateTimeFormat('sv-SE', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }))
    } catch {
      return event.startsAt.slice(0, 10)
    }
  }
  return zones.get(zone)!.format(new Date(event.startsAt))
}

export function formatSaleTime(iso: string, zoneId: string): string {
  const date = new Date(iso)
  try {
    const when = new Intl.DateTimeFormat('en-IN', {
      timeZone: zoneId,
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date)
    const zone =
      new Intl.DateTimeFormat('en-IN', { timeZone: zoneId, timeZoneName: 'short' })
        .formatToParts(date)
        .find((p) => p.type === 'timeZoneName')?.value ?? zoneId
    return `${when} ${zone}`
  } catch {
    return `${date.toISOString()} (${zoneId})`
  }
}

/** Day and short month for a date badge ("05", "Dec"), in the event's own time zone. */
export function dateBadge(iso: string, zoneId: string): { day: string; month: string } {
  const date = new Date(iso)
  const part = (options: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat('en-IN', { timeZone: zoneId, ...options }).format(date)
    } catch {
      return new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', ...options }).format(date)
    }
  }
  return { day: part({ day: '2-digit' }), month: part({ month: 'short' }) }
}

/** "₹1499 – ₹4999", or one price when every seat costs the same. */
export function formatPriceRange(min: number, max: number): string {
  return min === max ? formatInr(min) : `${formatInr(min)} – ${formatInr(max)}`
}

/** "Wankhede Stadium · Mumbai", without repeating a city the venue name already ends with. */
export function placeText(venueName: string, city: string): string {
  return venueName.endsWith(city) ? venueName : `${venueName} · ${city}`
}

/** "concert" → "Concert". */
export function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1)
}

export const GENERIC_ERROR = 'Something went wrong — please try again.'

/** Rupee amount as the UI shows it everywhere: no grouping, no trailing zeros. */
export function formatInr(amount: number): string {
  return `₹${amount}`
}

export function seatsLeftText(n: number): string {
  if (n <= 0) return 'Sold out'
  return n === 1 ? '1 seat left' : `${n} seats left`
}

/**
 * A wait as people say it: "42s", "4m 10s", "23h 59m". Zero parts are dropped ("1m", "2h"), and from an hour up the
 * seconds are left out. A daily email cap can make a Retry-After almost 24 hours long.
 */
export function formatWait(seconds: number): string {
  const total = Math.max(0, Math.ceil(seconds))
  const join = (big: number, bigUnit: string, small: number, smallUnit: string) =>
    small === 0 ? `${big}${bigUnit}` : `${big}${bigUnit} ${small}${smallUnit}`
  if (total < 60) return `${total}s`
  if (total < 3600) return join(Math.floor(total / 60), 'm', total % 60, 's')
  return join(Math.floor(total / 3600), 'h', Math.floor((total % 3600) / 60), 'm')
}
