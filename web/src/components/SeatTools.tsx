import { useState } from 'react'
import type { SeatView, Tier } from '../api/types'
import { adjacent } from '../adjacent'
import { TIER_NAME } from '../tiers'
import Icon from './Icons'

interface Props {
  seats: SeatView[]
  selected: ReadonlySet<number>
  locked: boolean
  change: (ids: Set<number>) => void
  angled: boolean
  switchView: (enabled: boolean) => void
  max: number
}

export default function SeatTools({ seats, selected, locked, change, angled, switchView, max }: Props) {
  const [size, setSize] = useState(2)
  const [tier, setTier] = useState<Tier | ''>('')
  const [finding, setFinding] = useState(false)
  const [failed, setFailed] = useState(false)
  const tiers = [...new Set(seats.map((s) => s.tier))]
  const choose = () => {
    const group = adjacent(seats, size, tier || undefined)
    setFailed(!group.length)
    if (!group.length) return
    change(new Set(group.map((s) => s.id)))
    setFinding(false)
    requestAnimationFrame(() => {
      const middle = group[Math.floor(group.length / 2)]
      document.querySelector<HTMLElement>('#seat-map [data-seat="' + middle.id + '"]')?.scrollIntoView?.({ block: 'center', inline: 'center' })
    })
  }
  return (
    <>
      <div className="seat-tools">
        <h3>Choose your seats</h3>
        {!locked && <button type="button" className="find-group" aria-expanded={finding}
          onClick={() => { setFinding(!finding); setFailed(false) }}>
          Find seats together <Icon name="down" size={15} />
        </button>}
        <div className="map-switch" role="group" aria-label="Seat map view">
          <button type="button" aria-pressed={!angled} onClick={() => switchView(false)}>
            <Icon name="grid" size={16} />Map
          </button>
          <button type="button" aria-pressed={angled} onClick={() => switchView(true)}>
            <Icon name="cube" size={17} />3D view
          </button>
        </div>
      </div>
      {finding && !locked && <div className="group-options">
        <label>Group size
          <select value={size} onChange={(event) => { setSize(Number(event.target.value)); setFailed(false) }}>
            {Array.from({ length: max - 1 }, (_, i) => <option key={i} value={i+2}>{i+2} seats</option>)}
          </select>
        </label>
        <label>Section
          <select value={tier} onChange={(event) => { setTier(event.target.value as Tier | ''); setFailed(false) }}>
            <option value="">Lowest price</option>
            {tiers.map((t) => <option key={t} value={t}>{TIER_NAME[t]}</option>)}
          </select>
        </label>
        <button type="button" className="primary" onClick={choose}>
          {selected.size ? 'Replace selection' : 'Select seats'}
        </button>
        {failed && <p role="status">No block of {size} seats left here. Try a smaller group or another section.</p>}
      </div>}
    </>
  )
}
