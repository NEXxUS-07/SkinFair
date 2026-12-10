import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import PhotoGuide, { PhotoTips, TIPS, guideSeen } from './PhotoGuide'

describe('Photo guide', () => {
  afterEach(() => { cleanup(); localStorage.clear() })

  it('lists every tip', () => {
    render(<PhotoTips />)
    for (const [, t] of TIPS) expect(screen.getByText(t)).toBeTruthy()
  })

  it('is shown once: closing it remembers that it was seen', () => {
    const onClose = vi.fn()
    expect(guideSeen()).toBe(false)
    render(<PhotoGuide open onClose={onClose} />)
    fireEvent.click(screen.getByTestId('photo-guide-ok'))
    expect(onClose).toHaveBeenCalled()
    expect(guideSeen()).toBe(true)
  })
})
