import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'
import SeatMap from './SeatMap'
import type { SeatView } from '../api/types'

const seat = (id: number, over: Partial<SeatView> = {}): SeatView => ({
  id,
  rowLabel: 'A',
  number: id,
  tier: 'PLATINUM',
  basePriceInr: 4999,
  state: 'AVAILABLE',
  ...over,
})

it('disables held and sold seats', () => {
  render(<SeatMap seats={[seat(1), seat(2, { state: 'HELD' }), seat(3, { state: 'SOLD' })]} selected={new Set()} onToggle={() => {}} />)
  const buttons = screen.getAllByRole('button')
  expect(buttons[0]).toBeEnabled()
  expect(buttons[1]).toBeDisabled()
  expect(buttons[2]).toBeDisabled()
})

it('limits selection to 8', async () => {
  const seats = Array.from({ length: 9 }, (_, i) => seat(i + 1))
  const onToggle = vi.fn()
  render(<SeatMap seats={seats} selected={new Set([1, 2, 3, 4, 5, 6, 7, 8])} onToggle={onToggle} />)
  await userEvent.click(screen.getByRole('button', { name: /Row A seat 9,/ }))
  expect(onToggle).not.toHaveBeenCalled()
  await userEvent.click(screen.getByRole('button', { name: /Row A seat 8,/ }))
  expect(onToggle).toHaveBeenCalledWith(8)
})

it('labels seats for screen readers', () => {
  render(<SeatMap seats={[seat(1)]} selected={new Set()} onToggle={() => {}} />)
  expect(screen.getByRole('button', { name: /Row A seat 1, PLATINUM, ₹4999, available/ })).toBeInTheDocument()
})

it('marks selected seats as pressed', () => {
  render(<SeatMap seats={[seat(1), seat(2)]} selected={new Set([1])} onToggle={() => {}} />)
  expect(screen.getByRole('button', { name: /seat 1,/ })).toHaveAttribute('aria-pressed', 'true')
  expect(screen.getByRole('button', { name: /seat 2,/ })).toHaveAttribute('aria-pressed', 'false')
})

it('is one tab stop, and the arrow keys move between seats that can be picked', async () => {
  const user = userEvent.setup()
  const seats = [
    seat(1),
    seat(2, { state: 'SOLD' }),
    seat(3),
    seat(4, { rowLabel: 'B', number: 1, tier: 'GOLD' }),
    seat(5, { rowLabel: 'B', number: 3, tier: 'GOLD' }),
  ]
  render(<SeatMap seats={seats} selected={new Set()} onToggle={() => {}} />)
  const a1 = screen.getByRole('button', { name: /Row A seat 1,/ })
  const a3 = screen.getByRole('button', { name: /Row A seat 3,/ })
  const b3 = screen.getByRole('button', { name: /Row B seat 3,/ })
  // only the first free seat is in the tab order
  expect(screen.getAllByRole('button').filter((b) => b.tabIndex === 0)).toEqual([a1])

  await user.tab()
  expect(a1).toHaveFocus()
  await user.keyboard('{ArrowRight}') // skips the sold seat 2
  expect(a3).toHaveFocus()
  await user.keyboard('{ArrowDown}') // the nearest seat by number in the next row
  expect(b3).toHaveFocus()
  await user.keyboard('{Home}')
  expect(screen.getByRole('button', { name: /Row B seat 1,/ })).toHaveFocus()
  await user.keyboard('{ArrowUp}')
  expect(a1).toHaveFocus()
  // the tab stop follows the focus
  expect(screen.getAllByRole('button').filter((b) => b.tabIndex === 0)).toEqual([a1])
})

it('starts the tab order at a selected seat', () => {
  render(<SeatMap seats={[seat(1), seat(2)]} selected={new Set([2])} onToggle={() => {}} />)
  expect(screen.getByRole('button', { name: /seat 2,/ })).toHaveAttribute('tabindex', '0')
  expect(screen.getByRole('button', { name: /seat 1,/ })).toHaveAttribute('tabindex', '-1')
})

it('groups rows into tier sections with their price and seats left', () => {
  const seats = [
    seat(1),
    seat(2, { state: 'SOLD' }),
    seat(3, { rowLabel: 'B', number: 1, tier: 'SILVER', basePriceInr: 1499 }),
  ]
  render(<SeatMap seats={seats} selected={new Set()} onToggle={() => {}} />)
  expect(screen.getByRole('group', { name: 'Platinum, ₹4999, 1 left' })).toBeInTheDocument()
  expect(screen.getByRole('group', { name: 'Silver, ₹1499, 1 left' })).toBeInTheDocument()
})
