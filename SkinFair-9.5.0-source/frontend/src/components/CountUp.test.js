import { describe, expect, it } from 'vitest'
import { format, parse } from './CountUp'

describe('count-up numbers', () => {
  it('keeps the format of the final value', () => {
    expect(format(parse('85.8%'), 1)).toBe('85.8%')
    expect(format(parse('85.8%'), 0)).toBe('0.0%')
    expect(format(parse('1,204'), 1)).toBe('1,204')
    expect(format(parse(42), 0.5)).toBe('21')
    expect(parse('n/a')).toBe(null)
    expect(parse('Version 9.12')).toBe(null)
  })
})
