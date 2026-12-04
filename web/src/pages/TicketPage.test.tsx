import { render, screen } from '@testing-library/react'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { AuthProvider } from '../auth/AuthContext'
import { clearSession } from '../auth/session'
import { signIn } from '../test-utils'
import TicketPage from './TicketPage'

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>()
  return { ...actual, api: { fetchTicket: vi.fn(), order: vi.fn(), catalogEvent: vi.fn() } }
})

const order = {
  orderId: 42,
  eventId: 3,
  status: 'CONFIRMED',
  totalInr: 9998,
  lines: [
    { seatId: 1, rowLabel: 'A', number: 1, priceInr: 4999 },
    { seatId: 2, rowLabel: 'A', number: 2, priceInr: 4999 },
  ],
  createdAt: '2026-12-02T10:00:00Z',
}

const event = {
  id: 3,
  title: 'Marina Jazz Night',
  artist: 'Marina Jazz Quartet',
  category: 'concert',
  venueName: 'Esplanade Concert Hall, Singapore',
  city: 'Singapore',
  zoneId: 'Asia/Singapore',
  startsAt: '2026-12-07T11:00:00Z',
  saleOpensAt: '2026-01-01T00:00:00Z',
  minPriceInr: 1499,
  maxPriceInr: 4999,
  totalSeats: 100,
  seatsLeft: 98,
  description: null,
}

function Where() {
  const loc = useLocation()
  return <p data-testid="where">{loc.pathname + loc.search}</p>
}

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <AuthProvider>
        <Routes>
          <Route path="/tickets/:orderId" element={<TicketPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </AuthProvider>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  vi.mocked(api.fetchTicket).mockReset()
  vi.mocked(api.fetchTicket).mockResolvedValue(null)
  vi.mocked(api.order).mockReset()
  vi.mocked(api.order).mockResolvedValue(order)
  vi.mocked(api.catalogEvent).mockReset()
  vi.mocked(api.catalogEvent).mockResolvedValue(event)
  vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x')
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  clearSession()
  sessionStorage.clear()
})

it('redirects a logged-out visitor to login and back', () => {
  renderAt('/tickets/42')
  expect(screen.getByTestId('where')).toHaveTextContent('/login?next=/tickets/42')
  expect(api.fetchTicket).not.toHaveBeenCalled()
})

it('shows the ticket link when logged in', () => {
  signIn()
  renderAt('/tickets/42')
  expect(screen.getByText('Preparing your ticket…')).toBeInTheDocument()
  expect(api.fetchTicket).toHaveBeenCalledWith(42)
})

it('shows what was bought: the event from the catalog, the seats and the amount paid', async () => {
  signIn()
  renderAt('/tickets/42')
  expect(await screen.findByRole('heading', { name: 'Marina Jazz Night' })).toBeInTheDocument()
  expect(api.order).toHaveBeenCalledWith(42)
  expect(api.catalogEvent).toHaveBeenCalledWith(3)
  expect(screen.getByText('Esplanade Concert Hall, Singapore')).toBeInTheDocument()
  expect(screen.getByText('A1, A2')).toBeInTheDocument()
  expect(screen.getByText('₹9998')).toBeInTheDocument()
  expect(screen.getByText('Surge · admit 2')).toBeInTheDocument()
})

it('still offers the ticket when the order details cannot be loaded', async () => {
  vi.mocked(api.order).mockRejectedValue(new TypeError('Failed to fetch'))
  signIn()
  renderAt('/tickets/42')
  expect(await screen.findByText(/order details can't be shown/)).toBeInTheDocument()
  expect(screen.getByText('Preparing your ticket…')).toBeInTheDocument()
  expect(api.fetchTicket).toHaveBeenCalledWith(42)
})

it('rejects a non-numeric order id', () => {
  signIn()
  renderAt('/tickets/abc')
  expect(screen.getByText('Ticket not found.')).toBeInTheDocument()
  expect(api.fetchTicket).not.toHaveBeenCalled()
})
