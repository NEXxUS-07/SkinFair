import { describe, expect, it, vi } from 'vitest'
vi.mock('../utils/native', async (orig) => ({ ...(await orig()), isNative: true }))
const { appliesTo } = await import('./Maintenance')

describe('Maintenance mode', () => {
  const m = { on: true, scope: 'phones' }
  it('closes the phone app for patients and signed-out people, not for admins', () => {
    expect(appliesTo(m, null)).toBe(true)
    expect(appliesTo(m, { role: 'patient' })).toBe(true)
    expect(appliesTo(m, { role: 'admin' })).toBe(false)
    expect(appliesTo(m, { role: 'super_admin' })).toBe(false)
  })
  it('lets doctors in when allowed, and does nothing when off', () => {
    expect(appliesTo({ ...m, allow_doctors: true }, { role: 'clinician' })).toBe(false)
    expect(appliesTo(m, { role: 'clinician' })).toBe(true)
    expect(appliesTo({ on: false }, { role: 'patient' })).toBe(false)
  })
})
