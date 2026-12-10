import { beforeEach, describe, expect, it, vi } from 'vitest'

// a fake phone: Capacitor says "native", Preferences is an in-memory store
const store = new Map()
// the phone's own networks, as the app's LocalNetwork plugin reports them
let netInfo = { addresses: [], gateways: [] }
vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: () => ({ addresses: async () => netInfo }),
}))
vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: async ({ key }) => ({ value: store.has(key) ? store.get(key) : null }),
    set: async ({ key, value }) => { store.set(key, value) },
    remove: async ({ key }) => { store.delete(key) },
  },
}))

const health = (id) => ({ ok: true, status: 200, json: async () => ({ classifier: true, server_id: id }) })

describe('phone app finds its server again', () => {
  beforeEach(() => { store.clear(); vi.resetModules(); netInfo = { addresses: [], gateways: [] } })

  it('switches to a remembered address of the same server and keeps the sign-in', async () => {
    store.set('skinfair_server', 'https://old-tunnel.example.com')
    store.set('skinfair_refresh', 'R1')
    store.set('skinfair_server_id', 'abc123')
    store.set('skinfair_known_servers', JSON.stringify(['https://old-tunnel.example.com', 'http://192.168.1.20:8787', 'http://10.0.0.9:8787']))
    globalThis.fetch = vi.fn(async (url) => {
      if (url.startsWith('http://192.168.1.20:8787')) return health('abc123')
      if (url.startsWith('http://10.0.0.9:8787')) return health('someone-else')   // another clinic's server
      throw new Error('unreachable')
    })
    const n = await import('./native')
    await n.initNative()
    const r = await n.findServer()
    expect(r).toMatchObject({ ok: true, changed: true, url: 'http://192.168.1.20:8787' })
    expect(n.getServer()).toBe('http://192.168.1.20:8787')
    expect(n.getRefreshToken()).toBe('R1')
    expect(store.get('skinfair_server')).toBe('http://192.168.1.20:8787')
  })

  it('uses the address the computer announced when nothing remembered answers', async () => {
    store.set('skinfair_server', 'https://old.example.com')
    store.set('skinfair_relay', 'skinfair-' + 'a'.repeat(32))
    store.set('skinfair_refresh', 'R1')
    globalThis.fetch = vi.fn(async (url) => {
      if (url.startsWith('https://ntfy.sh/')) return { text: async () => '{"event":"message","message":"https://new-tunnel.example.com"}\n' }
      if (url.startsWith('https://new-tunnel.example.com')) return health('x')
      throw new Error('unreachable')
    })
    const n = await import('./native')
    await n.initNative()
    expect((await n.findServer()).url).toBe('https://new-tunnel.example.com')
    expect(n.getRefreshToken()).toBe('R1')
  })

  it('keeps the saved profile and the addresses it learnt; a new QR code starts fresh', async () => {
    store.set('skinfair_server', 'http://192.168.1.20:8787')
    store.set('skinfair_refresh', 'R1')
    const n = await import('./native')
    await n.initNative()
    await n.saveProfile({ id: 'u1', email: 'a@b.c', full_name: 'A', role: 'patient' })
    await n.learnAddresses({ server_id: 'abc', urls: ['https://clinic.example.org'] })
    expect(n.savedProfile().email).toBe('a@b.c')
    expect(JSON.parse(store.get('skinfair_known_servers'))).toContain('https://clinic.example.org')
    await n.setServer('http://10.1.1.1:8787', '')
    expect(n.savedProfile()).toBeNull()
    expect(JSON.parse(store.get('skinfair_known_servers'))).toEqual(['http://10.1.1.1:8787'])
  })

  it('finds the clinic with no QR code: the announced address first, then this Wi-Fi', async () => {
    const n = await import('./native')
    globalThis.fetch = vi.fn(async (url) => {
      if (url.startsWith(`https://ntfy.sh/${n.PUBLIC_CHANNEL}`)) return { text: async () => '{"event":"message","message":"https://clinic-live.example.com"}\n' }
      if (url.startsWith('https://clinic-live.example.com')) return health('srv')
      throw new Error('unreachable')
    })
    expect(await n.discoverClinic()).toBe('https://clinic-live.example.com')
    // offline from the internet: found on the Wi-Fi
    globalThis.fetch = vi.fn(async (url) => {
      if (url.startsWith('http://192.168.1.37:8787')) return health('srv')
      throw new Error('unreachable')
    })
    const steps = []
    expect(await n.discoverClinic((s) => steps.push(s))).toBe('http://192.168.1.37:8787')
    expect(steps).toEqual(['Looking for your clinic…', 'Looking on this Wi-Fi or hotspot…'])
  })

  it("finds the computer on this phone's own hotspot and on the laptop's hotspot, with no internet", async () => {
    const n = await import('./native')
    netInfo = { addresses: [{ name: 'ap0', address: '10.97.143.1', prefix: 24 }], gateways: [] }
    globalThis.fetch = vi.fn(async (url) => {
      if (url.startsWith('http://10.97.143.55:8787')) return health('srv')
      throw new Error('unreachable')
    })
    expect(await n.discoverClinic()).toBe('http://10.97.143.55:8787')
    netInfo = { addresses: [{ name: 'wlan0', address: '10.42.0.23', prefix: 24 }], gateways: ['10.42.0.1'] }
    globalThis.fetch = vi.fn(async (url) => {
      if (url.startsWith('http://10.42.0.1:8787')) return health('srv')
      throw new Error('unreachable')
    })
    expect(await n.discoverClinic()).toBe('http://10.42.0.1:8787')
  })

  it('reconnects by itself when the computer moved to the phone hotspot (same server only, sign-in kept)', async () => {
    store.set('skinfair_server', 'http://192.168.1.20:8787')
    store.set('skinfair_refresh', 'R1')
    store.set('skinfair_server_id', 'abc123')
    netInfo = { addresses: [{ name: 'ap0', address: '192.168.43.1', prefix: 24 }], gateways: [] }
    globalThis.fetch = vi.fn(async (url) => {
      if (url.startsWith('http://192.168.43.7:8787')) return health('other-clinic')
      if (url.startsWith('http://192.168.43.120:8787')) return health('abc123')
      throw new Error('unreachable')
    })
    const n = await import('./native')
    await n.initNative()
    expect(await n.findServer()).toMatchObject({ ok: true, changed: true, url: 'http://192.168.43.120:8787' })
    expect(n.getRefreshToken()).toBe('R1')
  })

  it('an internet name without https:// still works; a Wi-Fi address stays http', async () => {
    const { normalizeServer } = await import('./native')
    expect(normalizeServer('synopsis-finish-hook-educational.trycloudflare.com')).toBe('https://synopsis-finish-hook-educational.trycloudflare.com')
    expect(normalizeServer('skin.myclinic.org/get-app')).toBe('https://skin.myclinic.org')
    expect(normalizeServer('192.168.1.49:8787')).toBe('http://192.168.1.49:8787')
    expect(normalizeServer('clinic-pc.local:8787')).toBe('http://clinic-pc.local:8787')
    expect(normalizeServer('http://10.0.0.5:8787/get-app#rc=x')).toBe('http://10.0.0.5:8787')
  })

  it('on the same Wi-Fi: uses the Wi-Fi address the computer announced (even if the internet link is blocked)', async () => {
    const n = await import('./native')
    globalThis.fetch = vi.fn(async (url) => {
      if (url.startsWith(`https://ntfy.sh/${n.PUBLIC_CHANNEL}`)) {
        return { text: async () => '{"event":"message","message":"https://blocked.trycloudflare.com"}\n{"event":"message","message":"http://192.168.5.23:8787"}\n' }
      }
      if (url.startsWith('http://192.168.5.23:8787')) return health('srv')
      throw new Error('blocked')
    })
    expect(await n.discoverClinic()).toBe('http://192.168.5.23:8787')
  })
})

describe('fixed internet address (Settings -> Phone)', () => {
  beforeEach(() => { store.clear(); vi.resetModules(); netInfo = { addresses: [], gateways: [] } })

  it('uses the built-in address until one is saved', async () => {
    const n = await import('./native')
    await n.initNative()
    expect(n.homeServer()).toBe(n.ONLINE_SERVER)
    expect(n.getServer()).toBe(n.ONLINE_SERVER)
  })

  it('saves an address that answers as a SkinFair server and uses it on the next start', async () => {
    globalThis.fetch = vi.fn(async (url) => {
      if (url.startsWith('https://clinic.example.com/api/health')) return health('srv1')
      throw new Error('unreachable')
    })
    let n = await import('./native')
    await n.initNative()
    const r = await n.setHomeServer('clinic.example.com')
    expect(r).toMatchObject({ ok: true, url: 'https://clinic.example.com' })
    expect(store.get('skinfair_home_server')).toBe('https://clinic.example.com')
    vi.resetModules()
    n = await import('./native')
    await n.initNative()
    expect(n.homeServer()).toBe('https://clinic.example.com')
    expect(n.getServer()).toBe('https://clinic.example.com')
  })

  it('refuses an address that does not answer, or that is not https', async () => {
    globalThis.fetch = vi.fn(async () => { throw new Error('unreachable') })
    const n = await import('./native')
    await n.initNative()
    expect((await n.setHomeServer('https://nobody.example.com')).ok).toBe(false)
    expect((await n.setHomeServer('http://192.168.1.5:8787')).ok).toBe(false)
    expect(store.has('skinfair_home_server')).toBe(false)
  })

  it('finds the server at the saved fixed address when the current one is gone', async () => {
    store.set('skinfair_home_server', 'https://clinic.example.com')
    store.set('skinfair_server', 'https://old.example.com')
    store.set('skinfair_refresh', 'R1')
    globalThis.fetch = vi.fn(async (url) => {
      if (url.startsWith('https://clinic.example.com')) return health('srv1')
      throw new Error('unreachable')
    })
    const n = await import('./native')
    await n.initNative()
    expect(await n.findServer()).toMatchObject({ ok: true, changed: true, url: 'https://clinic.example.com' })
    expect(n.getRefreshToken()).toBe('R1')
  })

  it('an empty address goes back to the built-in one', async () => {
    store.set('skinfair_home_server', 'https://clinic.example.com')
    const n = await import('./native')
    await n.initNative()
    await n.setHomeServer('')
    expect(n.homeServer()).toBe(n.ONLINE_SERVER)
    expect(store.has('skinfair_home_server')).toBe(false)
  })
})
