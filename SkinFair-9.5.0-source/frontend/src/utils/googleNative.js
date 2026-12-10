// Phone app: "Continue with Google". First Android's own account picker (Google returns a signed ID token for the
// clinic's Google client ID; the server checks it and signs the person in, new accounts are patients).
// If the picker fails (for example the app's signing key is not yet registered with Google, which shows as
// "developer error"), Google sign-in runs in the phone's browser instead: the app makes a one-time secret, the
// browser signs in with Google on the clinic server, and the app collects its session with that secret.
import { authApi } from './api'
import { getServer } from './native'

let ready = ''
const isCancel = (e) => /cancel|closed|dismiss|12501/i.test(String(e?.message || e?.code || e))

async function picker(clientId) {
  const { SocialLogin } = await import('@capgo/capacitor-social-login')
  if (ready !== clientId) {
    await SocialLogin.initialize({ google: { webClientId: clientId, mode: 'online' } })
    ready = clientId
  }
  const res = await SocialLogin.login({ provider: 'google', options: {} })
  const idToken = res?.result?.idToken
  if (!idToken) throw new Error('Google did not return a sign-in. Try again.')
  return authApi.googleIdToken(idToken)
}

function secret() {
  const b = new Uint8Array(32); crypto.getRandomValues(b)
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/** Sign in with Google in the phone's browser; resolves with the sign-in once the browser is done (5 minutes max). */
export async function googleBrowserSignIn() {
  const s = secret()
  window.open(`${getServer()}/api/auth/google/login?app=${s}`, '_blank')
  const end = Date.now() + 5 * 60 * 1000
  await wait(3000)
  while (Date.now() < end) {
    try {
      const r = await authApi.googleAppClaim(s)
      if (!r?.pending) return r
    } catch (e) {
      if (e?.response?.status && e.response.status !== 429 && e.response.status < 500) throw e
    }
    await wait(2000)
  }
  throw new Error('Google sign-in timed out. Try again.')
}

// Android's account picker errors, in words an administrator can act on
function explain(e) {
  const m = String(e?.message || e?.code || e)
  if (/developer|\b10\b|28444|no credential|NoCredential|not configured|invalid.*client|audience/i.test(m)) {
    return new Error('Google did not accept this app yet. In Google Cloud (the same project as the Web client ID): '
      + 'create an OAuth client of type Android, package ai.skinfair.app, with the SHA-1 shown in Admin panel > Google sign-in. '
      + 'Admin panel > Google sign-in must hold the Web application client ID, not the Android one. Changes can take a few minutes.')
  }
  if (/network|timeout|7:/i.test(m)) return new Error('No connection to Google. Check the internet and try again.')
  return new Error(`Google sign-in failed: ${m}`)
}

export async function googleNativeSignIn(clientId, { browser = false } = {}) {
  if (clientId) {
    try { return await picker(clientId) } catch (e) {
      if (isCancel(e)) throw e
      if (!browser || e?.response) throw (e?.response ? e : explain(e))   // a server answer is shown as it is
    }
  }
  if (browser) return googleBrowserSignIn()
  throw new Error('Google sign-in is not set up on this server.')
}
