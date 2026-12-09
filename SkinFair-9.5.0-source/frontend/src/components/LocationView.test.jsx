import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import LocationView, { shortName } from './LocationView'

const loc = {
  condition: 'Acne and Rosacea', point: [0.5, 0.5], box: [0.3, 0.3, 0.7, 0.7], heat: [[0, 0.5], [1, 0.2], [0, 0], [0, 0]],
  spots: [{ point: [0.4, 0.4], r: 0.02, strength: 1 }], boxes: [{ box: [0.45, 0.45, 0.55, 0.55], name: 'Acne', score: 0.8 }],
}

describe('LocationView', () => {
  afterEach(cleanup)
  it('names the condition at the pointer and counts the spots', () => {
    render(<LocationView src="x.jpg" loc={loc} />)
    expect(screen.getByText(/Acne here/)).toBeTruthy()
    expect(screen.getByText('Spots (1)')).toBeTruthy()
  })
  it('turns the pointer off', () => {
    render(<LocationView src="x.jpg" loc={loc} />)
    fireEvent.click(screen.getByRole('button', { name: /Pointer/ }))
    expect(screen.queryByText(/Acne here/)).toBeNull()
  })
  it('renders nothing without a location', () => {
    const { container } = render(<LocationView src="x.jpg" loc={null} />)
    expect(container.innerHTML).toBe('')
  })
  it('short names', () => {
    expect(shortName('Tinea, Ringworm, Candidiasis (Fungal)')).toBe('Ringworm / fungal')
    expect(shortName('Eczema')).toBe('Eczema')
  })
})
