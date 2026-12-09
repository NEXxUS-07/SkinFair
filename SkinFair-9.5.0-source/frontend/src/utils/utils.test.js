import { describe, expect, it } from 'vitest'
import { passwordScore } from '../components/AuthShell'
import { errorCode, errorMessage } from './api'
import { highRiskAlternatives, pct } from './classes'
import { summaryText } from './share'

describe('passwordScore', () => {
  it('requires 8+ characters with letters and digits', () => {
    expect(passwordScore('short1').ok).toBe(false)
    expect(passwordScore('lettersonly').ok).toBe(false)
    expect(passwordScore('Secret123x').ok).toBe(true)
    expect(passwordScore(' Secret123x').ok).toBe(false) // leading space is rejected by the API too
  })
  it('scores obvious passwords as weak', () => {
    expect(passwordScore('Password123!').score).toBeLessThanOrEqual(1)
    expect(passwordScore('a-Long#Passphrase-2026').score).toBe(4)
  })
})

describe('API error parsing', () => {
  it('reads the structured error format', () => {
    const e = { response: { status: 423, data: { error: { code: 'account_locked', message: 'Locked for 15 minutes' }, detail: 'Locked for 15 minutes' } } }
    expect(errorCode(e)).toBe('account_locked')
    expect(errorMessage(e)).toBe('Locked for 15 minutes')
  })
  it('falls back to legacy detail and network errors', () => {
    expect(errorMessage({ response: { data: { detail: 'Old style' } } })).toBe('Old style')
    expect(errorMessage({ code: 'ECONNABORTED', response: undefined })).toMatch(/timed out/)
  })
})

describe('clinical safety net', () => {
  it('flags high-risk classes at or above 20% that are not the top prediction', () => {
    const r = { predicted_class: 'nv', all_class_scores: { nv: 0.6, mel: 0.25, bcc: 0.1, bkl: 0.05 } }
    expect(highRiskAlternatives(r).map(([c]) => c)).toEqual(['mel'])
    expect(highRiskAlternatives({ predicted_class: 'mel', all_class_scores: { mel: 0.9, bcc: 0.1 } })).toEqual([])
  })
  it('formats percentages', () => {
    expect(pct(0.8603)).toBe('86.0%')
    expect(pct(null)).toBe('—')
  })
})

import { normalizeServer } from './native'

describe('normalizeServer (phone app: QR code / typed address)', () => {
  it('reads the desktop QR code that opens the download page', () => {
    expect(normalizeServer('http://192.168.1.49:8787/get-app')).toBe('http://192.168.1.49:8787')
  })
  it('accepts a typed address and the older skinfair:// code', () => {
    expect(normalizeServer(' 192.168.1.49:8787 ')).toBe('http://192.168.1.49:8787')
    expect(normalizeServer('skinfair://connect?u=http%3A%2F%2F10.0.0.5%3A8787')).toBe('http://10.0.0.5:8787')
    expect(normalizeServer('https://skinfair.example.org/')).toBe('https://skinfair.example.org')
  })
})

import { cmpVersion } from '../components/UpdateBanner'

describe('phone app update check', () => {
  it('compares versions numerically', () => {
    expect(cmpVersion('5.0.0', '4.2.0')).toBe(1)
    expect(cmpVersion('4.10.0', '4.9.9')).toBe(1)
    expect(cmpVersion('4.2.0', '4.2.0')).toBe(0)
    expect(cmpVersion('4.2', '4.2.1')).toBe(-1)
  })
})

describe('phone finds the computer again', () => {
  it('reads the private channel from the desktop QR code', async () => {
    const { relayFrom } = await import('./native')
    const ch = 'skinfair-0123456789abcdef0123456789abcdef'
    expect(relayFrom(`https://x.trycloudflare.com/get-app#rc=${ch}`)).toBe(ch)
    expect(relayFrom('http://192.168.1.5:8787/get-app')).toBe('')
    expect(relayFrom('https://x/get-app#rc=evil')).toBe('')
  })
})

describe('shared and spoken analysis summaries', () => {
  it('preserves uncertainty and high-risk alternatives together', () => {
    const text = summaryText({
      predicted_class: 'nv', risk_level: 'low', confidence: 0.55,
      uncertainty: { status: 'uncertain' }, all_class_scores: { nv: 0.55, mel: 0.25, bcc: 0.2 },
    })
    expect(text).toContain('Uncertain AI result')
    expect(text).toContain('Model score: 55.0%')
    expect(text).toContain('dermatology appointment soon')
  })

  it('includes the separate review flag for an uncertain phone photo', () => {
    const text = summaryText({
      skin_conditions: [{ name: 'Healthy skin', probability: 0.25 }],
      malignancy_risk: { flag: true },
    })
    expect(text).toContain('Uncertain AI skin-photo result')
    expect(text).toContain('flagged this photo')
  })
})
