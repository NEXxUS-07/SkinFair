import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { I18nProvider, useT } from '../i18n'
import hi from '../i18n/hi'
import { visibleNav } from '../components/nav'
import { isAdmin, isSuperAdmin, roleLabel } from './roles'
import { passkeysSupported } from './webauthn'

describe('roles', () => {
  it('treats super admins as admins', () => {
    expect(isAdmin({ role: 'super_admin' })).toBe(true)
    expect(isAdmin({ role: 'admin' })).toBe(true)
    expect(isAdmin({ role: 'clinician' })).toBe(false)
    expect(isSuperAdmin({ role: 'admin' })).toBe(false)
    expect(roleLabel('super_admin')).toBe('Super admin')
    expect(roleLabel('clinician')).toBe('Clinician')
  })
})

describe('navigation filtering', () => {
  const items = [{ to: '/a', label: 'A' }, { to: '/admin', label: 'Admin', admin: true }, { to: '/live', label: 'Live', feature: 'live_camera' },
    { to: '/reviews', label: 'Reviews', roles: ['clinician', 'admin', 'super_admin'] }]
  it('hides admin pages, switched-off features and role-limited pages', () => {
    const on = () => true
    expect(visibleNav(items, { role: 'super_admin' }, on).map((i) => i.to)).toEqual(['/a', '/admin', '/live', '/reviews'])
    expect(visibleNav(items, { role: 'researcher' }, on).map((i) => i.to)).toEqual(['/a', '/live'])
    expect(visibleNav(items, { role: 'clinician' }, (f) => f !== 'live_camera').map((i) => i.to)).toEqual(['/a', '/reviews'])
  })
})

function Probe({ text }) { return <span>{useT()(text)}</span> }

describe('i18n', () => {
  it('translates known text to Hindi and falls back to English', () => {
    localStorage.setItem('skinfair_lang', 'hi')
    render(<I18nProvider><Probe text="Dashboard" /><Probe text="Something untranslated" /></I18nProvider>)
    expect(screen.getByText(hi.Dashboard)).toBeTruthy()
    expect(screen.getByText('Something untranslated')).toBeTruthy()
    expect(document.documentElement.lang).toBe('hi')
    localStorage.removeItem('skinfair_lang')
  })
  it('has no empty Hindi strings', () => {
    expect(Object.values(hi).every((v) => typeof v === 'string' && v.trim().length > 0)).toBe(true)
  })
})

describe('passkeys', () => {
  it('are hidden where WebAuthn is unavailable', () => {
    expect(passkeysSupported()).toBe(false) // jsdom has no PublicKeyCredential
  })
})
