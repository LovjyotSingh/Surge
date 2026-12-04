import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router'
import { setUnauthorizedHandler } from './api/client'
import { AuthProvider } from './auth/AuthContext'
import { useAuth } from './auth/context'
import { loginPath } from './auth/redirect'
import EventPage from './pages/EventPage'
import EventsPage from './pages/EventsPage'
import LoginPage from './pages/LoginPage'
import OpsPage from './pages/OpsPage'
import SearchPage from './pages/SearchPage'
import SignupPage from './pages/SignupPage'
import TicketPage from './pages/TicketPage'
import VerifyPage from './pages/VerifyPage'

/** A 401 on an authenticated call means the session is over: the client clears it, this sends the user to log in again. */
function SessionGuard() {
  const navigate = useNavigate()
  const location = useLocation()
  const here = useRef(location)
  useEffect(() => {
    here.current = location
  })
  useEffect(() => {
    setUnauthorizedHandler(() => {
      const { pathname, search } = here.current
      if (pathname === '/login' || pathname === '/signup') return
      navigate(loginPath(pathname + search), { replace: true })
    })
    return () => setUnauthorizedHandler(null)
  }, [navigate])
  return null
}

/**
 * The light on a `.glow` card follows the mouse: one listener for the whole page sets --mx/--my on the card under the
 * pointer. A CSSOM write, so the strict CSP (no inline styles) allows it.
 */
function useCardGlow() {
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || !(e.target instanceof Element)) return
      const card = e.target.closest<HTMLElement>('.glow')
      if (!card) return
      const r = card.getBoundingClientRect()
      card.style.setProperty('--mx', `${e.clientX - r.left}px`)
      card.style.setProperty('--my', `${e.clientY - r.top}px`)
    }
    document.addEventListener('pointermove', onMove, { passive: true })
    return () => document.removeEventListener('pointermove', onMove)
  }, [])
}

function RequireAdmin({ children }: { children: ReactNode }) {
  const { user, isAdmin } = useAuth()
  if (!user) return <Navigate to={loginPath('/ops')} replace />
  if (!isAdmin) {
    return (
      <main className="page">
        <p className="empty">Admins only.</p>
      </main>
    )
  }
  return children
}

/** The Surge bolt, in the portfolio's gradient. */
function BrandMark() {
  return (
    <span className="brand-mark" aria-hidden="true">
      <svg viewBox="0 0 48 48" focusable="false">
        <defs>
          <linearGradient id="surge-bolt" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0" stopColor="#ff8a3d" />
            <stop offset="0.55" stopColor="#ff3d81" />
            <stop offset="1" stopColor="#8b5cff" />
          </linearGradient>
        </defs>
        <path d="M27.5 3 9 28h12.5L18 45l21-27H26.5L30 3z" fill="url(#surge-bolt)" />
      </svg>
    </span>
  )
}

function UserMenu() {
  const { user, logout } = useAuth()
  if (!user) {
    return (
      <div className="user-menu">
        <Link to="/login">Log in</Link>
        <Link to="/signup" className="btn-solid">
          Sign up
        </Link>
      </div>
    )
  }
  return (
    <div className="user-menu">
      <span className="avatar" aria-hidden="true">
        {user.displayName.trim().charAt(0).toUpperCase() || '?'}
      </span>
      <span className="user-name" title={user.email}>
        {user.displayName}
      </span>
      <button type="button" onClick={() => void logout()}>
        Log out
      </button>
    </div>
  )
}

function Header() {
  const { isAdmin } = useAuth()
  return (
    <header className="topbar">
      <div className="topbar-inner">
        <h1 className="brand">
          <Link to="/">
            <BrandMark />
            Surge
          </Link>
        </h1>
        <nav aria-label="Main" className="main-nav">
          <NavLink to="/" end>
            Events
          </NavLink>
          <NavLink to="/search">Search</NavLink>
          {isAdmin && <NavLink to="/ops">Ops</NavLink>}
        </nav>
        <UserMenu />
      </div>
    </header>
  )
}

function Footer() {
  return (
    <footer className="foot">
      <div className="foot-inner">
        <span>Surge · flash-sale ticketing on Java microservices</span>
        <a href="https://github.com/LovjyotSingh/Surge" target="_blank" rel="noopener noreferrer">
          Source on GitHub ↗
        </a>
      </div>
    </footer>
  )
}

export default function App() {
  useCardGlow()
  return (
    <BrowserRouter>
      <AuthProvider>
        <SessionGuard />
        <div className="shell">
          <Header />
          <Routes>
            <Route path="/" element={<EventsPage />} />
            <Route path="/search" element={<SearchPage />} />
            <Route path="/events/:id" element={<EventPage />} />
            <Route path="/tickets/:orderId" element={<TicketPage />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/signup" element={<SignupPage />} />
            <Route path="/verify" element={<VerifyPage />} />
            <Route
              path="/ops"
              element={
                <RequireAdmin>
                  <OpsPage />
                </RequireAdmin>
              }
            />
          </Routes>
          <Footer />
        </div>
      </AuthProvider>
    </BrowserRouter>
  )
}
