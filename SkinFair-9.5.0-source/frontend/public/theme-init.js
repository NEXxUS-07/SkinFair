// Applies the saved theme before first paint (separate file so the CSP can forbid inline scripts).
try {
  // desktop app: put back the saved look if this page's own storage is empty (first start on a new address)
  var saved = window.skinfairDesktop && window.skinfairDesktop.uiPrefs
  if (saved) for (var k in saved) if (localStorage.getItem(k) === null && typeof saved[k] === 'string') localStorage.setItem(k, saved[k])
  var t = localStorage.getItem('skinfair_theme') || 'system'
  if (t === 'dark' || (t === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark')
  var app = /SkinFairApp/.test(navigator.userAgent) || !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform())
  // Android app updated from 9.1 or older: the look saved back then would hide the new phone design. Move it to
  // Ember once and show the new welcome once; anything chosen in Settings afterwards is kept.
  var lv = Number(localStorage.getItem('skinfair_look_v') || 0)
  if (app && lv < 92) localStorage.removeItem('skinfair_onboarded')
  // 9.3: the new look (Ember) on every app, phone, web and desktop, once; the old looks stay in Settings and in the
  // account menu ("Old look")
  if (lv < 93) {
    localStorage.setItem('skinfair_style', 'ember')
    localStorage.setItem('skinfair_color', 'ember')
    localStorage.setItem('skinfair_look_v', '93')
  }
  var c = localStorage.getItem('skinfair_color') || 'ember'
  if (c !== 'green') document.documentElement.setAttribute('data-color', c)
  var st = localStorage.getItem('skinfair_style') || 'ember'
  if (st !== 'classic') document.documentElement.setAttribute('data-style', st === 'ember' ? 'ember' : 'glass')
} catch (e) { document.documentElement.setAttribute('data-style', 'glass') }
// 10.0: decide here, before the first paint, whether the opening animation plays (once per app start, phone and web;
// the desktop app plays it in its own start window). The page background is then already its navy.
try {
  var forced = /[?&]intro\b/.test(location.search)
  var play = forced || (!/SkinFairDesktop\//.test(navigator.userAgent) && !sessionStorage.getItem('sf_kinetic') &&
    !(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches))
  if (play) { document.documentElement.classList.add('sf-intro'); sessionStorage.setItem('sf_kinetic', '1') }
} catch (e) {}
