import { memo, useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { FocusEvent, KeyboardEvent, PointerEvent } from 'react'
import type { SeatView, Tier } from '../api/types'
import SeatTools from './SeatTools'
import { cssVars } from '../cssVars'
import { formatPriceRange } from '../format'
import { TIER_NAME } from '../tiers'

interface Props {
  seats: SeatView[]
  selected: ReadonlySet<number>
  onToggle: (seatId: number) => void
  maxSelect?: number
  tools?: { locked: boolean; change: (ids: Set<number>) => void; image?: string }
}

const TIERS: Tier[] = ['PLATINUM', 'GOLD', 'SILVER']

type Row = [label: string, seats: SeatView[]]

interface Section {
  tier: Tier
  rows: Row[]
}

interface TierInfo {
  min: number
  max: number
  left: number
}

function groupByRow(seats: SeatView[]): Row[] {
  const rows = new Map<string, SeatView[]>()
  for (const seat of seats) {
    const row = rows.get(seat.rowLabel)
    if (row) row.push(seat)
    else rows.set(seat.rowLabel, [seat])
  }
  return [...rows].map(([label, row]) => [label, [...row].sort((a, b) => a.number - b.number)])
}

/** Consecutive rows of one tier make a section; a row belongs to its first seat's tier. */
function groupByTier(rows: Row[]): Section[] {
  const sections: Section[] = []
  for (const row of rows) {
    const tier = row[1][0].tier
    const last = sections[sections.length - 1]
    if (last && last.tier === tier) last.rows.push(row)
    else sections.push({ tier, rows: [row] })
  }
  return sections
}

function tierInfo(seats: SeatView[]): Map<Tier, TierInfo> {
  const info = new Map<Tier, TierInfo>()
  for (const s of seats) {
    const t = info.get(s.tier) ?? { min: s.basePriceInr, max: s.basePriceInr, left: 0 }
    t.min = Math.min(t.min, s.basePriceInr)
    t.max = Math.max(t.max, s.basePriceInr)
    if (s.state === 'AVAILABLE') t.left += 1
    info.set(s.tier, t)
  }
  return info
}

const isEnabled = (seat: SeatView, selected: ReadonlySet<number>) => seat.state === 'AVAILABLE' || selected.has(seat.id)

function seatIdOf(target: EventTarget | null): number | null {
  if (!(target instanceof Element)) return null
  const id = target.closest<HTMLElement>('[data-seat]')?.dataset.seat
  return id === undefined ? null : Number(id)
}

function describeSeat(seat: SeatView, selected: boolean): string {
  const state = selected
    ? 'Selected'
    : seat.state === 'AVAILABLE'
      ? 'Available'
      : seat.state === 'HELD'
        ? 'Held by another buyer'
        : 'Sold'
  return `${TIER_NAME[seat.tier]} · ₹${seat.basePriceInr} · ${state}`
}

interface RowsProps {
  sections: Section[]
  info: Map<Tier, TierInfo>
  /** Grid column of seat number n is n - offset. */
  offset: number
  cols: number
  selected: ReadonlySet<number>
  full: boolean
  tabStop: number | null
  onToggle: (seatId: number) => void
  idPrefix: string
}

/** The seats themselves: memoized, so hovering (which only changes the details line) does not re-render 500 buttons. */
const SeatRows = memo(function SeatRows({ sections, info, offset, cols, selected, full, tabStop, onToggle, idPrefix }: RowsProps) {
  return sections.map((section, i) => {
    const t = info.get(section.tier)
    const headId = `${idPrefix}-tier-${i}`
    const name = t
      ? `${TIER_NAME[section.tier]}, ${formatPriceRange(t.min, t.max)}, ${t.left === 0 ? 'none left' : `${t.left} left`}`
      : TIER_NAME[section.tier]
    return (
      // The heading's parts are laid out apart, so the group gets its name spelled out with commas.
      <div key={headId} className={`tier-block tier-${section.tier.toLowerCase()}`} role="group" aria-label={name}>
        <p className="tier-head" aria-hidden="true">
          <span className="tier-name">{TIER_NAME[section.tier]}</span>
          {t && <span className="tier-price">{formatPriceRange(t.min, t.max)}</span>}
          <span className="tier-rule" aria-hidden="true" />
          {t && <span className="tier-left">{t.left === 0 ? 'none left' : `${t.left} left`}</span>}
        </p>
        {section.rows.map(([label, row]) => (
          <div className="seat-row" key={label}>
            <span className="row-label" aria-hidden="true">
              {label}
            </span>
            {row.map((seat) => {
              const isSelected = selected.has(seat.id)
              const available = seat.state === 'AVAILABLE'
              const state = isSelected ? 'selected' : seat.state.toLowerCase()
              return (
                <button
                  key={seat.id}
                  type="button"
                  data-seat={seat.id}
                  className={`seat tier-${seat.tier.toLowerCase()} ${state}`}
                  style={{ gridColumn: seat.number - offset }}
                  tabIndex={seat.id === tabStop ? 0 : -1}
                  aria-label={`Row ${seat.rowLabel} seat ${seat.number}, ${seat.tier}, ₹${seat.basePriceInr}, ${seat.state.toLowerCase()}`}
                  aria-pressed={available || isSelected ? isSelected : undefined}
                  disabled={!available && !isSelected}
                  onClick={() => {
                    if (!isSelected && full) return
                    onToggle(seat.id)
                  }}
                >
                  {isSelected ? seat.number : null}
                </button>
              )
            })}
            <span className="row-label end" aria-hidden="true" style={{ gridColumn: cols + 2 }}>
              {label}
            </span>
          </div>
        ))}
      </div>
    )
  })
})

/**
 * The seat map: a stage, then one section per tier with its price. Every seat is a real button with a full accessible
 * name. The map is one tab stop: the arrow keys move between seats that can be picked (Home and End jump to the ends of
 * a row). Seats shrink to fit the box down to 20px; below that the box scrolls sideways, never the page.
 */
export default function SeatMap({ seats, selected, onToggle, maxSelect = 8, tools }: Props) {
  const [angled, setAngled] = useState(false)
  const [rotation, setRotation] = useState(0)
  const full = selected.size >= maxSelect
  const idPrefix = useId()
  const gridRef = useRef<HTMLDivElement>(null)
  const scrollRef = useRef<HTMLDivElement>(null)
  const [active, setActive] = useState<number | null>(null)
  const [peekId, setPeekId] = useState<number | null>(null)
  const [overflows, setOverflows] = useState(false)

  const rows = useMemo(() => groupByRow(seats), [seats])
  const sections = useMemo(() => groupByTier(rows), [rows])
  const info = useMemo(() => tierInfo(seats), [seats])
  const byId = useMemo(() => new Map(seats.map((s) => [s.id, s])), [seats])
  const numbers = seats.map((s) => s.number)
  const min = numbers.length ? Math.min(...numbers) : 1
  const max = numbers.length ? Math.max(...numbers) : 1
  const cols = max - min + 1
  const offset = min - 2 // column 1 is the row label

  // The seats the arrow keys can reach, row by row in display order.
  const reachable = useMemo(
    () => rows.map(([, row]) => row.filter((s) => isEnabled(s, selected))),
    [rows, selected],
  )

  // The map's one tab stop: the seat last focused while it can still be picked, else the first selected or free seat.
  const tabStop = useMemo(() => {
    const current = active === null ? undefined : byId.get(active)
    if (current && isEnabled(current, selected)) return current.id
    const flat = reachable.flat()
    return (flat.find((s) => selected.has(s.id)) ?? flat[0])?.id ?? null
  }, [active, byId, reachable, selected])

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLDivElement>) => {
      const id = seatIdOf(e.target)
      if (id === null) return
      const r = reachable.findIndex((row) => row.some((s) => s.id === id))
      if (r < 0) return
      const row = reachable[r]
      const i = row.findIndex((s) => s.id === id)
      const nearest = (target: SeatView[]) =>
        target.reduce((best, s) => (Math.abs(s.number - row[i].number) < Math.abs(best.number - row[i].number) ? s : best))
      let next: SeatView | undefined
      if (e.key === 'ArrowLeft') next = row[i - 1]
      else if (e.key === 'ArrowRight') next = row[i + 1]
      else if (e.key === 'Home') next = row[0]
      else if (e.key === 'End') next = row[row.length - 1]
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        const step = e.key === 'ArrowUp' ? -1 : 1
        for (let k = r + step; k >= 0 && k < reachable.length && !next; k += step) {
          if (reachable[k].length) next = nearest(reachable[k])
        }
      } else return
      e.preventDefault()
      if (!next) return
      setActive(next.id)
      gridRef.current?.querySelector<HTMLButtonElement>(`[data-seat="${next.id}"]`)?.focus()
    },
    [reachable],
  )

  const onFocus = useCallback((e: FocusEvent<HTMLDivElement>) => {
    const id = seatIdOf(e.target)
    if (id === null) return
    setActive(id)
    setPeekId(id)
  }, [])

  const onPointerOver = useCallback((e: PointerEvent<HTMLDivElement>) => {
    const id = seatIdOf(e.target)
    if (id !== null) setPeekId(id)
  }, [])

  const onPointerLeave = useCallback(() => {
    setPeekId(seatIdOf(document.activeElement))
  }, [])

  // On a narrow screen the map scrolls sideways inside its box: start in the middle, facing the stage.
  useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    let centred = false
    const check = () => {
      const over = el.scrollWidth > el.clientWidth + 1
      setOverflows(over)
      if (over && !centred) {
        el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2
        centred = true
      }
    }
    const observer = new ResizeObserver(check)
    observer.observe(el)
    return () => observer.disconnect()
  }, [angled, cols])

  const peek = peekId === null ? undefined : byId.get(peekId)
  const tiersHere = TIERS.filter((t) => info.has(t))

  return (
    <div className={angled ? 'seatmap angled' : 'seatmap'} id="seat-map"
      style={cssVars({ '--cols': cols, '--yaw': rotation + 'deg', '--rows': rows.length })}>
      {tools && <SeatTools seats={seats} selected={selected} locked={tools.locked} change={tools.change}
        max={maxSelect} angled={angled} switchView={setAngled} />}
      <div className="seatmap-top">
        <ul className="legend" aria-label="Seat tiers">
          {tiersHere.map((t) => (
            <li key={t} className={`tier-${t.toLowerCase()}`}>
              <span className="sw" aria-hidden="true" />
              {TIER_NAME[t]}
              <span className="sr-only">, </span>
              <b>{formatPriceRange(info.get(t)!.min, info.get(t)!.max)}</b>
            </li>
          ))}
        </ul>
        <ul className="legend" aria-label="Seat states">
          <li>
            <span className="seat available" aria-hidden="true" />
            Available
          </li>
          <li>
            <span className="seat selected" aria-hidden="true" />
            Selected
          </li>
          <li>
            <span className="seat held" aria-hidden="true" />
            Held
          </li>
          <li>
            <span className="seat sold" aria-hidden="true" />
            Sold
          </li>
        </ul>
      </div>

      {angled && <div className="orbit">
        <label>Rotate
          <input aria-label="Rotate venue" type="range" min="-14" max="14" value={rotation}
            aria-valuetext={rotation + '°'} onChange={(e) => setRotation(Number(e.target.value))} />
        </label>
        <button type="button" onClick={() => setRotation(0)}>Reset</button>
        <small>Illustrative layout</small>
      </div>}
      <div className="seat-scroll" ref={scrollRef}>
        <div className="seat-canvas">
          <div className="stage">
            {angled && <div className="stage-wall" aria-hidden="true">
              <div className="rig" />
              <div className="screen-set">
                {[0,1,2].map((i) => <div key={i}>{tools?.image && <img src={tools.image} width="504" height="330" alt="" />}</div>)}
              </div>
              <i /><i /><i /><i />
            </div>}
            Stage
          </div>
          <div
            ref={gridRef}
            className="seat-grid"
            role="group"
            aria-label="Seats"
            aria-describedby={`${idPrefix}-keys`}
            onKeyDown={onKeyDown}
            onFocus={onFocus}
            onPointerOver={onPointerOver}
            onPointerLeave={onPointerLeave}
          >
            <div className="ruler" aria-hidden="true">
              {Array.from({ length: cols }, (_, i) => (
                <span key={i} style={{ gridColumn: i + 2 }}>
                  {min + i}
                </span>
              ))}
            </div>
            <SeatRows
              sections={sections}
              info={info}
              offset={offset}
              cols={cols}
              selected={selected}
              full={full}
              tabStop={tabStop}
              onToggle={onToggle}
              idPrefix={idPrefix}
            />
          </div>
        </div>
      </div>

      <div className="seat-foot">
        <p className="seat-peek" aria-hidden="true">
          {peek ? (
            <>
              <b>
                Row {peek.rowLabel} · Seat {peek.number}
              </b>{' '}
              · {describeSeat(peek, selected.has(peek.id))}
            </>
          ) : (
            <>
              <span className="mouse-only">Point at a seat for its price · arrow keys move between seats</span>
              <span className="touch-only">Tap a seat to pick it</span>
            </>
          )}
        </p>
        <p className={full ? 'seat-limit' : undefined} aria-live="polite">
          {full ? `${maxSelect} seats is the most per order` : `Pick up to ${maxSelect} seats`}
          {overflows && <span className="scroll-hint"> · swipe sideways for more</span>}
        </p>
      </div>
      <p id={`${idPrefix}-keys`} className="sr-only">
        Use the arrow keys to move between seats, and Enter or Space to pick one.
      </p>
    </div>
  )
}
