import { describe, expect, it } from 'vitest'
import { firstName, grade } from './Dashboard'

describe('Dashboard helpers', () => {
  it('greets by first name, skipping titles', () => {
    expect(firstName('Dr. Asha Rao')).toBe('Asha')
    expect(firstName('prof Lee')).toBe('Lee')
    expect(firstName('')).toBe('there')
    expect(firstName(null)).toBe('there')
  })
  it('grades the fairness score', () => {
    expect(grade(0.9)).toBe('A')
    expect(grade(0.85)).toBe('A')
    expect(grade(0.8)).toBe('B')
    expect(grade(0.7)).toBe('C')
    expect(grade(0.5)).toBe('D')
    expect(grade(null)).toBe('—')
  })
})
