import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'

const create = vi.fn()
const pin = { id: 'm1', label: 'Back mole', site: 'back', pos: [0, 1.08, -0.19], count: 1, risk: 'medium', trend: null, created_at: '2026-12-01T10:00:00Z' }
vi.mock('../components/Body3D', () => ({
  FIGURE_SPOTS: { back: [[0, 1.08, -0.19]], face: [[0, 1.44, 0.2]] },
  default: ({ pins, onPin }) => <div data-testid="body">{pins.map((p) => <button key={p.id} onClick={() => onPin(p.id)}>pin {p.label}</button>)}</div>,
}))
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'patient' } }) }))
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))
vi.mock('../utils/api', async (orig) => ({
  ...(await orig()),
  moleApi: {
    list: () => Promise.resolve([pin]),
    get: () => Promise.resolve({ ...pin, history: [{ id: 'p1', name: 'Melanocytic nevus', risk: 'low', confidence: 0.9, image_url: '/static/x.jpg', created_at: '2026-12-01T10:00:00Z' }] }),
    create: (b) => { create(b); return Promise.resolve({ ...pin, id: 'm2', label: b.label, history: [] }) },
    update: vi.fn(), remove: vi.fn(),
  },
  historyApi: { list: () => Promise.resolve({ items: [] }) },
}))

const { default: Moles } = await import('./Moles')
const page = () => render(<MemoryRouter><Moles /></MemoryRouter>)

describe('Mole map', () => {
  afterEach(cleanup)

  it('lists pins and opens a pin with its history', async () => {
    page()
    fireEvent.click(await screen.findByText('pin Back mole'))
    expect(await screen.findByText('Melanocytic nevus')).toBeTruthy()
    expect(screen.getByTestId('mole-detail')).toBeTruthy()
  })

  it('pins a new mole by body area', async () => {
    page()
    await screen.findByText('pin Back mole')
    fireEvent.click(screen.getByTestId('mole-add'))
    fireEvent.change(screen.getByTestId('mole-site'), { target: { value: 'face' } })
    fireEvent.change(screen.getByTestId('mole-label'), { target: { value: 'Nose spot' } })
    fireEvent.click(screen.getByTestId('mole-save'))
    await waitFor(() => expect(create).toHaveBeenCalledWith({ patient_ref: null, label: 'Nose spot', site: 'face', pos: [0, 1.44, 0.2], prediction_id: null }))
  })
})
