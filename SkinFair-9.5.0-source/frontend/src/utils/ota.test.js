import { describe, expect, it } from 'vitest'
import { decide, isNewer, toManifest } from './ota'

describe('over-the-air update decision', () => {
  const t = (d) => d.toString(36)
  it('takes only a newer build', () => {
    expect(isNewer(`9.11.0-${t(2000)}`, `9.11.0-${t(1000)}`)).toBe(true)
    expect(isNewer(`9.11.0-${t(1000)}`, `9.11.0-${t(2000)}`)).toBe(false)
    expect(isNewer(`9.11.0-${t(1)}`, `9.11.0-${t(1)}`)).toBe(false)
    expect(isNewer(`9.10.0-${t(9999)}`, `9.11.0-${t(1)}`)).toBe(false)       // an older desktop server
    expect(isNewer(`9.12.0-${t(1)}`, `9.11.0-${t(9999)}`)).toBe(true)
    expect(isNewer('nonsense', `9.11.0-${t(1)}`)).toBe(false)
  })
  it('skips builds that failed and builds that need a newer APK', () => {
    const info = { build: `9.11.1-${t(5)}`, min_native: 91100 }
    expect(decide(info, { mine: `9.11.0-${t(4)}`, nativeBuild: 91100 })).toBe('download')
    expect(decide(info, { mine: `9.11.0-${t(4)}`, nativeBuild: 91000 })).toBe('old-native')
    expect(decide(info, { mine: `9.11.0-${t(4)}`, nativeBuild: 91100, failed: [info.build] })).toBe('failed-before')
    expect(decide(info, { mine: info.build, nativeBuild: 91100 })).toBe('none')
    expect(decide({ build: null }, {})).toBe('none')
  })
  it('turns the server file list into the updater manifest, dropping bad entries', () => {
    const h = 'a'.repeat(64)
    const m = toManifest([
      { file_name: 'index.html', file_hash: h, path: '/api/app/web-file/b1/index.html' },
      { file_name: 'x.js', file_hash: 'short', path: '/api/app/web-file/b1/x.js' },
      { file_name: 'y.js', file_hash: h, path: 'https://evil.example/y.js' },
    ], 'https://clinic.example')
    expect(m).toEqual([{ file_name: 'index.html', file_hash: h, download_url: 'https://clinic.example/api/app/web-file/b1/index.html' }])
  })
})
