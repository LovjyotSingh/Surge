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

  it('opens on Dubai Comedy Festival Night and keeps the larger concert available', async () => {
    const user = userEvent.setup()
    const comedy = { ...lineup[2], title: 'Dubai Comedy Festival Night', venueName: 'Mall of the Emirates, Dubai' }
    open(false, [show, comedy])
    const hero = within(await screen.findByRole('region', { name: 'Featured events' }))
    expect(hero.getByRole('heading')).toHaveAccessibleName(comedy.title)
    expect(hero.getByText(comedy.venueName)).toBeInTheDocument()
    expect(hero.getByRole('link', { name: 'Get tickets' })).toHaveAttribute('href', '/events/10')
    await user.click(hero.getByRole('button', { name: 'Next event' }))
    expect(hero.getByRole('heading')).toHaveAccessibleName(show.title)
  })

  it('keeps the Dubai preview after the date without advertising it for sale', async () => {
    const comedy = { ...lineup[2], title: 'Dubai Comedy Festival Night', startsAt: '2001-01-01T14:00:00Z' }
    open(false, [show, comedy])
    const hero = within(await screen.findByRole('region', { name: 'Featured events' }))
    expect(hero.getByText('Past event')).toBeInTheDocument()
    expect(hero.queryByRole('link', { name: 'Get tickets' })).not.toBeInTheDocument()
    expect(within(screen.getByRole('list')).getAllByRole('link')).toHaveLength(1)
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

  it('opens event notes, keeps focus and restores the poster after changing shows', async () => {
    const user = userEvent.setup()
    open(false, [{ ...show, description: 'A live band' }, lineup[2]])
    const flip = await screen.findByRole('button', { name: 'Show info' })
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

  it('changes posters on a horizontal drag without also opening a pass', async () => {
    const user = userEvent.setup()
    open()
    const target = await screen.findByRole('button', { name: 'Show info' })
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

  it('uses the venue date even when the same instant falls in different months', async () => {
    const user = userEvent.setup()
    const startsAt = '2099-01-31T19:15:00Z'
    const { container } = open(false, [
      { ...show, startsAt },
      { ...lineup[2], startsAt, zoneId: 'Asia/Dubai' },
    ])
    const dates = await screen.findByRole('button', { name: 'Dates' })
    const dialog = container.querySelector('dialog')!
    // jsdom lacks the native dialog methods. Limit these stand-ins to this element.
    dialog.showModal = () => { dialog.open = true }
    dialog.close = () => { dialog.open = false }
    await user.click(dates)
    const panel = within(screen.getByRole('dialog', { name: 'Event dates' }))
    expect(panel.getByRole('button', { name: /31 January 2099/ })).toBeEnabled()
    await user.click(panel.getByRole('button', { name: 'Next month with shows' }))
    await user.click(panel.getByRole('button', { name: /1 February 2099/ }))
    expect(dialog.open).toBe(false)
    const results = within(screen.getByRole('list'))
    expect(results.getByRole('link', { name: 'Pop night' })).toBeInTheDocument()
    expect(results.queryByRole('link', { name: 'Laughs' })).not.toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Comedy' }))
    expect(results.getByRole('link', { name: 'Laughs' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Dates' })).toBeInTheDocument()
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
