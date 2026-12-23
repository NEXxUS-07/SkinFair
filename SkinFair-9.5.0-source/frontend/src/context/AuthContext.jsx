import { clearAllRecents } from '../utils/recents'
import { forgetAll, ownedBy } from '../utils/offlineCache'
import { clearAsyncCache } from '../hooks/useAsync'
import { forgetLocation } from '../utils/location'
import { forgetNotifications } from '../utils/notifications'
import { clearAllDots } from '../utils/dots'
import { forgetLast } from '../utils/lastResult'
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { authApi } from '../utils/api'
import { getServer, isNative, learnAddresses, savedProfile, saveProfile, stopBackgroundCheck } from '../utils/native'
import { lostConnection } from '../utils/connection'

const AuthContext = createContext(null)

/** Session state. Tokens live in httpOnly cookies; on load we ask /auth/me (the API client refreshes
 *  an expired access token automatically using the refresh cookie). */
export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  // feature switches for this role + read-only "view as" state (admin console)
  const [access, setAccess] = useState({ features: {}, read_only: false })
  useEffect(() => { if (user?.id) ownedBy(user.id) }, [user?.id])   // 9.11: offline copy belongs to this account

  useEffect(() => {
    // Android app without a server yet: nothing to ask (the Connect screen comes first)
    if (isNative && !getServer()) { setLoading(false); return }
    // phone app: open at once, signed in, with the saved profile; the server is asked in the background.
    // If it cannot be reached the app stays signed in and reconnects by itself (no new sign-in, no new QR code).
    const saved = isNative ? savedProfile() : null
    if (saved) { setUser(saved); setLoading(false) }
    authApi.me().then(setUser).catch((e) => {
      if (saved && !e?.response) { lostConnection(); return }
      setUser(null)
    }).finally(() => setLoading(false))
  }, [])

  // the profile (role, name, picture) is fetched again when the app comes back to the screen, so an approval or a
  // role change made by an administrator shows at once
  useEffect(() => {
    const vis = () => { if (!document.hidden && user) authApi.me().then(setUser).catch(() => {}) }
    document.addEventListener('visibilitychange', vis)
    return () => document.removeEventListener('visibilitychange', vis)
  }, [user?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // phone app: the server is back (maybe at a new address): refresh the profile
  useEffect(() => {
    const back = () => authApi.me().then(setUser).catch(() => {})
    window.addEventListener('skinfair:reconnected', back)
    return () => window.removeEventListener('skinfair:reconnected', back)
  }, [])

  // phone app: keep the profile and every address of the server, to reconnect by itself later
  useEffect(() => {
    if (!isNative) return
    saveProfile(user).catch(() => {})
    if (user?.email) {
      authApi.connectInfo().then((info) => {
        learnAddresses(info)
        // the clinic moved to a cloud server: offer to switch (MovedBanner)
        if (isNative && info?.moved_to && getServer() !== info.moved_to) window.dispatchEvent(new CustomEvent('skinfair:moved', { detail: info.moved_to }))
      }).catch(() => {})
    }
  }, [user?.id, user?.email]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!user) { setAccess({ features: {}, read_only: false }); return }
    authApi.features().then(setAccess).catch(() => {})
  }, [user])

  useEffect(() => {
    const onLogout = () => setUser(null)
    window.addEventListener('skinfair:logout', onLogout)
    return () => window.removeEventListener('skinfair:logout', onLogout)
  }, [])

  // returns {mfa_required, mfa_token} when two-factor authentication is on, else the user
  const login = useCallback((email, password) => authApi.login(email, password).then((d) => { if (d.mfa_required) return d; setUser(d.user); return d.user }), [])
  const verify2fa = useCallback((body) => authApi.verify2fa(body).then((d) => { setUser(d.user); return d.user }), [])
  const register = useCallback((body) => authApi.register(body).then((d) => { if (d.user) setUser(d.user); return d }), [])
  const verifyEmail = useCallback((token) => authApi.verifyEmail(token).then((d) => { setUser(d.user); return d.user }), [])
  const logout = useCallback(async () => {
    forgetLocation()
    forgetNotifications(); clearAllDots(); forgetLast()
    forgetAll()   // the offline copy of results belongs to this account only
    clearAllRecents()   // 10.0: recent items belong to this account
    clearAsyncCache()   // the saved home screen too
    stopBackgroundCheck()   // no more alerts on this phone for this account
    try { await authApi.logout() } catch { /* already signed out */ }
    // drop offline copies of this user's API data so the next person on this device cannot see them
    try { await Promise.all(['api-read', 'images'].map((c) => window.caches?.delete(c))) } catch { /* no Cache API */ }
    setUser(null)
  }, [])
  const refresh = useCallback(() => authApi.me().then(setUser), [])
  // a switched-off feature is hidden; unknown features default to on
  const can = useCallback((feature) => access.features?.[feature] !== false, [access])

  const value = useMemo(() => ({ user, loading, login, verify2fa, register, verifyEmail, logout, refresh, setUser, access, can }),
    [user, loading, login, verify2fa, register, verifyEmail, logout, refresh, access, can])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export const useAuth = () => useContext(AuthContext)
