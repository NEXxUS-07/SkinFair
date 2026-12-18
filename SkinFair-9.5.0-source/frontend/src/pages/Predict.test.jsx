import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { ADVICE, ScreeningResult } from './Predict'
import { highRiskAlternatives } from '../utils/classes'

const wrap = (ui) => render(<MemoryRouter>{ui}</MemoryRouter>)

describe('Predict: screening result', () => {
  afterEach(cleanup)
  it('explains a rejected (not skin) image', () => {
    wrap(<ScreeningResult r={{ analysis_type: 'rejected', image_type: 'not_skin', message: 'Try a photo of skin.' }} preview="x.jpg" />)
    expect(screen.getByText(/doesn.t look like a skin image/)).toBeTruthy()
    expect(screen.getByText('Try a photo of skin.')).toBeTruthy()
  })
  it('describes healthy skin as a match rather than a diagnosis', () => {
    wrap(<ScreeningResult r={{ analysis_type: 'skin', image_type: 'skin_photo',
      skin_conditions: [{ name: 'Healthy skin', probability: 0.9 }, { name: 'Eczema', probability: 0.05 }] }} preview="x.jpg" />)
    expect(screen.getByText('Closest match is healthy skin')).toBeTruthy()
  })
  it('admits uncertainty when no condition clearly wins', () => {
    wrap(<ScreeningResult r={{ analysis_type: 'skin', image_type: 'skin_photo',
      skin_conditions: [{ name: 'Eczema', probability: 0.25 }, { name: 'Psoriasis', probability: 0.22 }] }} preview="x.jpg" />)
    expect(screen.getByTestId('result-unsure')).toBeTruthy()
  })
})

describe('Predict: advice and melanoma safety net', () => {
  it('has advice for every risk level', () => {
    expect(Object.keys(ADVICE).sort()).toEqual(['high', 'low', 'medium'])
  })
  it('flags a high-risk class that is not the top prediction', () => {
    const r = { predicted_class: 'nv', all_class_scores: { nv: 0.6, mel: 0.3, bcc: 0.05, bkl: 0.05 } }
    expect(highRiskAlternatives(r).map(([c]) => c)).toEqual(['mel'])
  })
  it('flags nothing when high-risk classes are unlikely', () => {
    expect(highRiskAlternatives({ predicted_class: 'nv', all_class_scores: { nv: 0.95, mel: 0.03 } })).toEqual([])
    expect(highRiskAlternatives(null)).toEqual([])
  })
})
