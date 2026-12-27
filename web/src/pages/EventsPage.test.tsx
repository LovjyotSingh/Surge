import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../api/client'
import { AuthContext } from '../auth/context'
import type { Auth } from '../auth/context'
import type { CatalogEvent } from '../api/types'
import { SavedProvider } from '../components/Saved'
import EventsPage from './EventsPage'

const show: CatalogEvent = {
  id: 13, title: 'Pop night', artist: null, category: 'concert', city: 'Delhi',
  zoneId: 'Asia/Kolkata', venueName: 'Hall', description: null,
  startsAt: '2099-01-01T15:00:00Z', saleOpensAt: '2020-01-01T11:00:00Z',
  totalSeats: 150, seatsLeft: 70, minPriceInr: 100, maxPriceInr: 500,
}
const lineup = [
  { ...show, id: 1, title: 'Old show', startsAt: '2001-01-01T15:00:00Z', totalSeats: 500 },
  show,
  { ...show, id: 10, title: 'Laughs', category: 'comedy', city: 'Dubai', totalSeats: 40 },
]
function open(saved = false, content = lineup) {
  vi.spyOn(api, 'catalogEvents').mockResolvedValue({
    content, totalElements: content.length, size: 100, page: 0, totalPages: 1,
  })
  return render(
    <MemoryRouter>
      <AuthContext.Provider value={{ user: null } as Auth}>
        <SavedProvider><EventsPage saved={saved} /></SavedProvider>
      </AuthContext.Provider>
    </MemoryRouter>,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('Discovery', () => {
  it('features upcoming shows, navigates in both directions and filters the grid', async () => {
    const user = userEvent.setup()
    open()
    const featured = within(await screen.findByRole('region', { name: 'Featured events' }))
    expect(featured.getByRole('link', { name: 'Get tickets' })).toHaveAttribute('href','/events/13')
    expect(screen.getByRole('option', { name: 'All location' })).toHaveValue('')
    const next = featured.getByRole('button', { name: 'Next event' })
    next.focus()
    await user.keyboard('{ArrowRight}')
    expect(featured.getByRole('link', { name: 'Get tickets' })).toHaveAttribute('href', '/events/10')
    await user.keyboard('{ArrowLeft}')
    expect(next).toHaveFocus()
    await user.click(next)
    expect(featured.getByRole('link', { name: 'Get tickets' })).toHaveAttribute('href','/events/10')
    await user.click(featured.getByRole('button', { name: 'Previous event' }))
    expect(featured.getByRole('link', { name: 'Get tickets' })).toHaveAttribute('href','/events/13')
    await user.click(screen.getByRole('button', { name: 'Comedy' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(1)
    await user.selectOptions(screen.getByLabelText('Filter by location'), 'Delhi')
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'All' }))
    await user.click(screen.getByRole('button', { name: 'View past events' }))
    expect(screen.getByRole('link', { name: 'Old show' })).toBeInTheDocument()
  })

  it('keeps the hero and card hearts in sync and saves locally across visits', async () => {
    const user = userEvent.setup()
    const view = open()
    const hearts = await screen.findAllByRole('button', { name: 'Save Pop night' })
    await user.click(hearts[0])
    expect(hearts[1]).toHaveAttribute('aria-pressed', 'true')
    view.unmount()
    open(true)
    await user.click(await screen.findByRole('button', { name: 'Save Pop night' }))
    expect(screen.getByText(/Tap the heart/)).toBeInTheDocument()
  })

  it('keeps the catalog accessible after the last scheduled show', async () => {
    open(false, [lineup[0]])
    expect(await screen.findByRole('heading', { name: 'Past events' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View seats' })).toHaveAttribute('href', '/events/1')
  })

  it('flips a sleeve, keeps focus and resets to the front of the next record', async () => {
    const user = userEvent.setup()
    open(false, [{ ...show, description: 'A live band' }, lineup[2]])
    const flip = await screen.findByRole('button', { name: 'Flip cover for event details' })
    await user.click(flip)
    expect(flip).toHaveAttribute('aria-expanded', 'true')
    expect(flip).toHaveAccessibleDescription('A live band ₹100 – ₹500')
    await user.keyboard('{ArrowRight}')
    expect(flip).toHaveFocus()
    expect(flip).toHaveAttribute('aria-expanded', 'false')
    expect(screen.getByRole('link', { name: 'Get tickets' })).toHaveAttribute('href', '/events/10')
    await user.keyboard('{ArrowLeft}')
    expect(flip).toHaveAttribute('aria-expanded', 'false')
  })

  it('changes records on a horizontal drag without also flipping the new sleeve', async () => {
    const user = userEvent.setup()
    open()
    const target = await screen.findByRole('button', { name: 'Flip cover for event details' })
    await user.pointer([
      { keys: '[MouseLeft>]', target, coords: { clientX: 200, clientY: 50 } },
      { target, coords: { clientX: 50, clientY: 55 } },
      { keys: '[/MouseLeft]', target },
    ])
    expect(screen.getByRole('link', { name: 'Get tickets' })).toHaveAttribute('href', '/events/10')
    expect(target).toHaveAttribute('aria-expanded', 'false')
    await user.click(target)
    expect(target).toHaveAttribute('aria-expanded', 'true')
  })

  it('sorts a filtered lineup without reordering the carousel or changing the selected layout', async () => {
    const user = userEvent.setup()
    open(false, [show, { ...lineup[2], minPriceInr: 50, seatsLeft: 32, startsAt: '2099-01-02T14:30:00Z' }])
    const list = await screen.findByRole('list')
    const order = () => within(list).getAllByRole('link').map((link) => link.textContent)
    await user.click(screen.getByRole('button', { name: 'Lineup view' }))
    expect(list).toHaveClass('lineup')
    const sort = screen.getByLabelText('Sort events')
    await user.selectOptions(sort, 'price')
    expect(order()).toEqual(['Laughs', 'Pop night'])
    await user.click(screen.getByRole('button', { name: 'Comedy' }))
    expect(order()).toEqual(['Laughs'])
    expect(sort).toHaveValue('price')
    await user.click(screen.getByRole('button', { name: 'All' }))
    await user.selectOptions(sort, 'seats')
    expect(order()).toEqual(['Pop night', 'Laughs'])
    expect(list).toHaveClass('lineup')
    expect(screen.getByRole('link', { name: 'Get tickets' })).toHaveAttribute('href', '/events/13')
    await user.click(screen.getByRole('button', { name: 'Grid view' }))
    expect(list).not.toHaveClass('lineup')
    expect(sort).toHaveValue('seats')
  })
})
