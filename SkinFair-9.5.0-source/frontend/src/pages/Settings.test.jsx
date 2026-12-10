import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'

const setHomeServer = vi.fn()
vi.mock('../utils/native', async (orig) => ({
  ...(await orig()),
  ONLINE_SERVER: 'https://built-in.example.com',
  homeServer: () => 'https://built-in.example.com',
  setHomeServer: (...a) => setHomeServer(...a),
}))
vi.mock('../context/ToastContext', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }))

const { FixedAddress } = await import('./Settings')

describe('Settings: fixed internet address', () => {
  afterEach(() => { cleanup(); setHomeServer.mockReset() })

  it('shows the built-in address and no reset button', () => {
    render(<FixedAddress />)
    expect(screen.getByLabelText('Fixed internet address').value).toBe('https://built-in.example.com')
    expect(screen.queryByText('Use the built-in address')).toBeNull()
  })

  it('tests and saves a new address', async () => {
    setHomeServer.mockResolvedValue({ ok: true, message: 'Connected.', url: 'https://clinic.example.com' })
    render(<FixedAddress />)
    fireEvent.change(screen.getByLabelText('Fixed internet address'), { target: { value: 'clinic.example.com' } })
    fireEvent.click(screen.getByText('Test and save'))
    await waitFor(() => expect(screen.getByLabelText('Fixed internet address').value).toBe('https://clinic.example.com'))
    expect(setHomeServer).toHaveBeenCalledWith('clinic.example.com')
    expect(screen.getByText('Use the built-in address')).toBeTruthy()
  })

  it('shows why an address was not saved', async () => {
    setHomeServer.mockResolvedValue({ ok: false, message: 'That address did not answer.' })
    render(<FixedAddress />)
    fireEvent.click(screen.getByText('Test and save'))
    expect(await screen.findByText('That address did not answer.')).toBeTruthy()
  })
})
