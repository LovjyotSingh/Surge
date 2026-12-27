import { useEffect, useRef } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import Icon from './Icons'

export default function QuickFind() {
  const field = useRef<HTMLInputElement>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const searching = location.pathname === '/search'
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (e.key !== '/' || document.querySelector('dialog[open]') || e.altKey || e.metaKey || e.ctrlKey || e.defaultPrevented) return
      if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input, textarea, select'))) return
      const target = searching ? document.querySelector<HTMLInputElement>('.find input[type=search]') : field.current
      if (target && target.getClientRects().length) {
        e.preventDefault()
        target.focus()
      }
    }
    document.addEventListener('keydown', shortcut)
    return () => document.removeEventListener('keydown', shortcut)
  }, [searching])

  return (
    <div className="quick-find">
      <Link to="/search" className={searching ? 'search-route active' : 'search-route'} aria-label="Search">
        <Icon name="search" size={19} /> <span>Search</span>
      </Link>
      {!searching && <form role="search" aria-label="Quick search" key={location.pathname}
        onSubmit={(event) => {
          event.preventDefault()
          const q = field.current?.value.trim()
          navigate(q ? '/search?q=' + encodeURIComponent(q) : '/search')
        }}>
        <button type="submit" aria-label="Search"><Icon name="search" size={18} /></button>
        <input ref={field} aria-label="Search artists, events or venues" type="search" name="q" autoComplete="off" placeholder="Search artists, events or venues" />
        <kbd aria-hidden="true">/</kbd>
      </form>}
    </div>
  )
}
