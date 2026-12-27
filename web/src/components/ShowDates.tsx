import { useRef, useState } from 'react'
import Icon from './Icons'

interface Props {
  dates: string[]
  selected: string
  choose: (date: string) => void
}

const noon = (key: string) => new Date(key + 'T12:00:00Z')
const label = (key: string, options: Intl.DateTimeFormatOptions) =>
  noon(key).toLocaleDateString('en-GB', { ...options, timeZone: 'UTC' })

export default function ShowDates({ dates, selected, choose }: Props) {
  const panel = useRef<HTMLDialogElement>(null)
  const [month, setMonth] = useState('')
  const live = new Set(dates)
  const months = [...new Set(dates.map(d => d.slice(0, 7)))].sort()
  const active = months.includes(month) ? month : months[0]
  const index = months.indexOf(active)
  const first = active + '-01'
  const last = active ? new Date(Date.UTC(noon(first).getUTCFullYear(), noon(first).getUTCMonth() + 1, 0)).getUTCDate() : 0
  const pick = (key: string) => {
    panel.current?.close()
    choose(key)
  }

  return (
    <>
      <button type="button" className="day-picker" aria-haspopup="dialog" disabled={!active && !selected}
        onClick={() => {
          setMonth(selected.slice(0, 7) || months[0])
          panel.current?.showModal()
        }}>
        <Icon name="calendar" size={16} />
        {selected ? label(selected, { day: 'numeric', month: 'short' }) : 'Dates'}
        <Icon name="down" size={14} />
      </button>
      <dialog className="tour-calendar" ref={panel} aria-label="Event dates" onClick={e => {
        if (e.target === panel.current) panel.current.close()
      }}>
        <div className="calendar-sheet">
          <div className="calendar-head"><strong>Pick a date</strong>
            <button type="button" className="circle" aria-label="Close dates" onClick={() => panel.current?.close()}><Icon name="close" /></button>
          </div>
          {active ? <>
            <div className="calendar-month">
              <button type="button" className="circle" aria-label="Previous month with shows" disabled={index < 1} onClick={() => setMonth(months[index - 1])}><Icon name="back" /></button>
              <strong aria-live="polite">{label(first, { month: 'long', year: 'numeric' })}</strong>
              <button type="button" className="circle" aria-label="Next month with shows" disabled={index === months.length - 1} onClick={() => setMonth(months[index + 1])}><Icon name="forward" /></button>
            </div>
            <div className="days">
              {['Mo','Tu','We','Th','Fr','Sa','Su'].map(day => <span key={day}>{day}</span>)}
              {Array.from({ length: (noon(first).getUTCDay() + 6) % 7 }, (_, i) => <i key={i} />)}
              {Array.from({ length: last }, (_, i) => {
                const key = active + '-' + String(i + 1).padStart(2, '0')
                return live.has(key) ? <button type="button" key={key} aria-pressed={selected === key}
                  aria-label={label(key, { dateStyle: 'full' })} onClick={() => pick(key)}>{i + 1}</button>
                  : <span key={key}>{i + 1}</span>
              })}
            </div>
          </> : <p>No dates match the current filters.</p>}
          <button type="button" className="any-date" onClick={() => pick('')}>All dates</button>
        </div>
      </dialog>
    </>
  )
}
