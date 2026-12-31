import { getSupabase, logout, storageKey } from '@/lib/supabase/client'
import { expired, isOwner, loginError, technicalEmail, unavailable, unconfirmed } from './login'
import { backgroundLimit, inspectPin, maxAttempts, pinDatabase, pinSupported, removePin,
  savePin, sessionKey, tryPin, validPin } from './pin'

export type State =
  | { status: 'checking' | 'leaving' | 'enroll' | 'password' }
  | { status: 'owner'; pin: 'enabled' | 'disabled' | 'unsupported' }
  | { status: 'locked'; failures: number }
  | { status: 'login' | 'busy' | 'blocked' | 'config'; message: string }

export function sessionController(render: (value: State) => void) {
  let version = 0
  let disposed = false
  let leaving = false
  let signing = false
  let hadSession = false
  let timer: number | undefined
  let unsubscribe: (() => void) | undefined
  let channel: BroadcastChannel | undefined
  let id = ''
  let fresh = ''
  let grant = ''
  let challenge = ''
  let hiddenAt: number | undefined
  let backgroundTimer: number | undefined
  let processing = false
  // In-memory state can survive a PIN challenge, never a session change.
  let scope = {}

  function forget() {
    scope = {}
    const previous = id
    id = fresh = grant = challenge = ''
    if (previous) void removePin(previous)
  }

  function show(state: State) {
    if (!disposed) render(state)
  }

  function signedOut(message = hadSession ? expired : '') {
    version++
    forget()
    hadSession = false
    if (!leaving) show({ status: 'login', message })
  }

  function block() {
    if (leaving || disposed) return
    version++
    grant = ''
    show({ status: 'blocked', message: navigator.onLine ? unavailable : 'Нет подключения к интернету' })
  }

  async function leave(reason = '') {
    if (leaving) return
    leaving = true
    scope = {}
    version++
    window.clearTimeout(timer)
    show({ status: 'leaving' })
    const previous = id
    id = fresh = grant = challenge = ''
    const cleanup = previous ? removePin(previous) : Promise.resolve()
    let confirmed = false
    try {
      confirmed = await logout()
    } catch { /* Always remove the local session, including on transport errors. */ }
    await cleanup
    leaving = false
    try {
      localStorage.removeItem(storageKey)
      signedOut(confirmed ? reason : unconfirmed)
    } catch {
      show({ status: 'config', message: 'Не удалось очистить сессию. Удалите данные сайта в браузере.' })
    }
  }

  async function gate(current: number) {
    if (!channel || !pinSupported()) {
      grant = challenge = ''
      show(fresh === id ? { status: 'owner', pin: 'unsupported' } : { status: 'password' })
      return
    }
    try {
      const entry = await inspectPin(id)
      if (current !== version) return
      challenge = ''
      if (!entry) {
        grant = ''
        show({ status: fresh === id ? 'enroll' : 'password' })
        return
      }
      fresh = ''
      if (!entry.verifier) show({ status: 'owner', pin: 'disabled' })
      else if (grant === entry.revision) show({ status: 'owner', pin: 'enabled' })
      else {
        challenge = entry.revision
        show({ status: 'locked', failures: entry.failures })
      }
    } catch {
      if (current !== version) return
      grant = challenge = ''
      show(fresh === id ? { status: 'owner', pin: 'unsupported' } : { status: 'password' })
    }
  }

  async function verify() {
    if (disposed || leaving || signing) return
    if (!navigator.onLine) return block()
    const current = ++version
    show({ status: 'checking' })
    try {
      const auth = getSupabase().auth
      const session = await auth.getSession()
      if (current !== version) return
      if (session.error) {
        if (session.error.status === 400 || session.error.status === 401 || session.error.status === 403) {
          return leave(expired)
        }
        return block()
      }
      if (!session.data.session) return signedOut()
      const { data, error } = await auth.getUser(session.data.session.access_token)
      if (current !== version) return
      if (!navigator.onLine) return block()
      if (error) {
        if (error.status === 401 || error.status === 403 || error.code === 'session_not_found') {
          return leave(expired)
        }
        return block()
      }
      if (!isOwner(data.user)) return leave('Не удалось выполнить вход')
      hadSession = true
      const key = sessionKey(session.data.session.access_token, data.user.id)
      if (id && id !== key) forget()
      id = key
      Object.assign(scope,{identity:key})
      await gate(current)
    } catch {
      if (current === version) block()
    }
  }

  async function pinAction(pin: string | null) {
    if (disposed || leaving || processing || !id || (pin !== null && !validPin(pin))) return
    if (!navigator.onLine) return block()
    const key = id
    const revision = challenge
    const enroll = fresh === key
    if (!enroll && (!revision || pin === null)) return
    processing = true
    const current = ++version
    show({ status: 'checking' })
    try {
      if (enroll) {
        const saved = await savePin(key, pin)
        if (current === version) {
          grant = saved
          fresh = ''
        }
        channel?.postMessage('changed')
      } else {
        const failures = await tryPin(key, revision, pin!)
        if (failures === maxAttempts && key === id) {
          channel?.postMessage('changed')
          return await leave('Пять неверных попыток. Войдите по паролю.')
        }
        if (failures) channel?.postMessage('attempt')
        else if (current === version) grant = revision
      }
    } catch {
      if (key === id) {
        fresh = grant = challenge = ''
        show({ status: 'password' })
      }
      return
    } finally {
      processing = false
    }
    if (key === id) await verify()
  }

  async function login(name: string, password: string) {
    const email = technicalEmail(name)
    if (!email || !password || signing || leaving || disposed) return false
    if (!navigator.onLine) { block(); return false }
    signing = true
    const current = ++version
    show({ status: 'busy', message: '' })
    try {
      const { data, error } = await getSupabase().auth.signInWithPassword({ email, password })
      if (current !== version) return false
      if (error) {
        signedOut(loginError(error))
        return true
      }
      fresh = sessionKey(data.session.access_token, data.user.id)
    } catch {
      if (current === version) signedOut(unavailable)
      return false
    } finally {
      signing = false
    }
    await verify()
    return false
  }

  function schedule() {
    if (leaving || signing || processing || disposed) return
    window.clearTimeout(timer)
    timer = window.setTimeout(verify, 0)
  }
  function storage(event: StorageEvent) {
    if (event.key === null || event.key === storageKey) {
      if (!event.newValue) signedOut()
      else {
        version++
        show({ status: 'checking' })
        schedule()
      }
    }
  }
  function lock() {
    version++
    grant = fresh = challenge = ''
    if (id) show({ status: 'checking' })
  }
  function resume() {
    window.clearTimeout(backgroundTimer)
    if (hiddenAt !== undefined && (Date.now() - hiddenAt >= backgroundLimit || Date.now() < hiddenAt)) lock()
    hiddenAt = undefined
    schedule()
  }
  function visible() {
    if (document.visibilityState === 'visible') resume()
    else if (hiddenAt === undefined) {
      hiddenAt = Date.now()
      backgroundTimer = window.setTimeout(lock, backgroundLimit)
    }
  }

  function start() {
    try {
      if (pinSupported()) {
        channel = new BroadcastChannel(pinDatabase)
        channel.onmessage = event => {
          if (event.data === 'changed') lock()
          schedule()
        }
      }
    } catch { /* Without a channel only a fresh password login is allowed. */ }
    try {
      const saved = localStorage.getItem(storageKey)
      hadSession = Boolean(saved)
      if (saved) {
        // Remember the cleanup key even if the first request is offline.
        // Access still requires getUser() and a separate PIN decision.
        try {
          const cached = JSON.parse(saved)
          id = sessionKey(cached.access_token, cached.user.id)
        } catch { /* Auth validates or rejects the stored session below. */ }
      }
      const { data } = getSupabase().auth.onAuthStateChange(event => {
        if (event === 'SIGNED_OUT') signedOut()
        else if (event !== 'INITIAL_SESSION') schedule()
      })
      unsubscribe = () => data.subscription.unsubscribe()
    } catch {
      show({ status: 'config', message: 'Приложение пока не настроено. Проверьте конфигурацию и доступ к хранилищу браузера.' })
      return
    }
    window.addEventListener('offline', block)
    window.addEventListener('online', schedule)
    window.addEventListener('storage', storage)
    window.addEventListener('pagehide', lock)
    window.addEventListener('pageshow', resume)
    document.addEventListener('visibilitychange', visible)
    void verify()
  }

  function stop() {
    disposed = true
    version++
    window.clearTimeout(timer)
    window.clearTimeout(backgroundTimer)
    channel?.close()
    unsubscribe?.()
    window.removeEventListener('offline', block)
    window.removeEventListener('online', schedule)
    window.removeEventListener('storage', storage)
    window.removeEventListener('pagehide', lock)
    window.removeEventListener('pageshow', resume)
    document.removeEventListener('visibilitychange', visible)
  }
  return { start, stop, login, leave, verify, pinAction, sessionScope: () => scope, ownerId: () => id.split('/')[0]! }
}
