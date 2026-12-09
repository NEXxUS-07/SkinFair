import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./api', () => ({ careApi: { locate: vi.fn() } }))
const { careApi } = await import('./api')
const { fastLocate, lastKnown, forgetLocation, better } = await import('./location')

// a fake phone: the rough fix answers getCurrentPosition, the precise one streams fixes through watchPosition
const fakeGeo = ({ rough, fixes = [], gap = 10 }) => ({
  getCurrentPosition: (ok, err) => (rough ? setTimeout(() => ok({ coords: rough }), 5) : err(new Error('no'))),
  watchPosition: (ok, err) => {
    if (!fixes.length) { setTimeout(() => err(new Error('no')), 5); return 1 }
    fixes.forEach((c, i) => setTimeout(() => ok({ coords: c }), gap * (i + 1)))
    return 1
  },
  clearWatch: () => {},
})

describe('fastLocate', () => {
  beforeEach(() => { localStorage.clear(); careApi.locate.mockReset() })

  it('answers from the last known place first, then better fixes, and remembers the best', async () => {
    localStorage.setItem('skinfair.lastLocation', JSON.stringify({ lat: 1, lon: 2, accuracy: 50, at: Date.now() }))
    careApi.locate.mockResolvedValue({ lat: 10, lon: 20, accuracy_km: 10, city: 'Pune', country: 'India' })
    let calls = 0
    navigator.geolocation = fakeGeo({ rough: { latitude: 10.001, longitude: 20.001, accuracy: 800 },
      fixes: [{ latitude: 10.001, longitude: 20.001, accuracy: 60 }, { latitude: 10.001, longitude: 20.001, accuracy: 15 }] })
    const seen = []
    const best = await fastLocate((l) => { calls += 1; seen.push(l.source) })
    expect(seen[0]).toBe('cache')
    expect(best.accuracy).toBe(15)
    expect(calls).toBeGreaterThanOrEqual(2)
    expect(lastKnown().accuracy).toBe(15)
  })

  it('never replaces a precise fix with a rough one', async () => {
    careApi.locate.mockImplementation(() => new Promise((r) => setTimeout(() => r({ lat: 5, lon: 5, accuracy_km: 10 }), 40)))
    navigator.geolocation = fakeGeo({ fixes: [{ latitude: 1, longitude: 1, accuracy: 10 }] })
    const best = await fastLocate(() => {})
    expect(best.lat).toBe(1)
  })

  it('works without GPS and forgets on sign-out', async () => {
    careApi.locate.mockResolvedValue({ lat: 3, lon: 4, accuracy_km: 10 })
    const best = await fastLocate(() => {}, { useGps: false })
    expect(best.source).toBe('ip')
    forgetLocation()
    expect(lastKnown()).toBeNull()
  })

  it('on a phone with GPS never uses the computer\'s internet location', async () => {
    careApi.locate.mockResolvedValue({ lat: 50, lon: 50, accuracy_km: 10 })
    navigator.geolocation = fakeGeo({ rough: { latitude: 1, longitude: 1, accuracy: 900 }, fixes: [{ latitude: 1, longitude: 1, accuracy: 12 }] })
    const best = await fastLocate(() => {})
    expect(careApi.locate).not.toHaveBeenCalled()
    expect(best.accuracy).toBe(12)
  })

  it('falls back to the internet location only when the phone gives none', async () => {
    careApi.locate.mockResolvedValue({ lat: 50, lon: 50, accuracy_km: 10 })
    navigator.geolocation = fakeGeo({})
    const best = await fastLocate(() => {}, { cached: false })
    expect(best.source).toBe('ip')
  })

  it('ignores a rougher fix unless we really moved', () => {
    const cur = { lat: 0, lon: 0, accuracy: 10 }
    expect(better({ lat: 0.0001, lon: 0, accuracy: 900 }, cur, Date.now())).toBe(false)
    expect(better({ lat: 0.0001, lon: 0, accuracy: 5 }, cur, Date.now())).toBe(true)
    expect(better({ lat: 0.1, lon: 0, accuracy: 900 }, cur, Date.now())).toBe(true)
  })
})
