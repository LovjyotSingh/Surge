import { lazy, Suspense, useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import { BrowserRouter, Link, Navigate, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router'
import { setUnauthorizedHandler } from './api/client'
import { AuthProvider } from './auth/AuthContext'
import { useAuth } from './auth/context'
import { loginPath } from './auth/redirect'
import Icon from './components/Icons'
import QuickFind from './components/QuickFind'
import { SavedProvider } from './components/Saved'
import { useSaved } from './saved'
import EventsPage from './pages/EventsPage'
import LoginPage from './pages/LoginPage'
import SearchPage from './pages/SearchPage'
import SignupPage from './pages/SignupPage'
import VerifyPage from './pages/VerifyPage'

const OpsPage = lazy(() => import('./pages/OpsPage'))
const TicketPage = lazy(() => import('./pages/TicketPage'))
const EventPage = lazy(() => import('./pages/EventPage'))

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

function RouteTop() {
  const { pathname } = useLocation()
  useEffect(() => {
    document.documentElement.scrollTop = 0
  }, [pathname])
  return null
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

function BrandMark() {
  return (
    <svg className="brand-mark" viewBox="0 0 36 32" fill="currentColor" aria-hidden="true">
      <path d="M12 1h24l-6 8H6zm-6 11h23l-6 8H0zm0 11h24l-6 8H0z" />
    </svg>
  )
}

function UserMenu() {
  const { user, logout } = useAuth()
  if (!user) {
    return (
      <div className="user-menu">
        <Link className="login-link" to="/login">Log in</Link>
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
  const { ids } = useSaved()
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
          <NavLink className="home-link" to="/" end>
            Events
          </NavLink>
          <QuickFind />
          <NavLink to="/saved" className="saved-link"><Icon name="heart" size={19} /><span>Saved</span>{ids.length > 0 && <b>{ids.length}</b>}</NavLink>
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
        <span>Surge · Live events</span>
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
        <RouteTop />
        <SavedProvider>
          <div className="shell">
            <a className="skip" href="#main-content">Skip to content</a>
            <Header />
            <div id="main-content" tabIndex={-1} />
            <Suspense fallback={<main className="page" role="status">Loading…</main>}>
              <Routes>
                <Route path="/" element={<EventsPage key="home" />} />
                <Route path="/saved" element={<EventsPage key="saved" saved />} />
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
            </Suspense>
            <Footer />
          </div>
        </SavedProvider>
      </AuthProvider>
    </BrowserRouter>
  )
}
