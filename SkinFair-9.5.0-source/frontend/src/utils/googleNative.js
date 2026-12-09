// Phone app: "Continue with Google" with Android's own account picker. Google returns a signed ID token for the
// clinic's Google client ID; the server checks it with Google and signs the person in (new accounts are patients).
import { authApi } from './api'

let ready = ''
export async function googleNativeSignIn(clientId) {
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
