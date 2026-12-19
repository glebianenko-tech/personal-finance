// A local screen lock only. Supabase, never this verifier, authorizes requests.
export const pinDatabase = 'personal-finance.pin.v1'
export const backgroundLimit = 60_000
export const maxAttempts = 5
const iterations = 600_000
const store = 'sessions'

export function validPin(value: string) {
  return /^[0-9]{4}$/.test(value)
}

export function sessionKey(token: string, userId: string) {
  // Used only for namespacing after getUser(), not as proof of identity.
  const part = token.split('.')[1]
  if (!part || !userId) throw new Error('Нет идентификатора сессии')
  const payload = JSON.parse(atob(part.replaceAll('-', '+').replaceAll('_', '/')))
  if (payload.sub !== userId || typeof payload.session_id !== 'string' ||
      !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(payload.session_id)) {
    throw new Error('Неверная сессия')
  }
  return userId + '/' + payload.session_id
}

const encode = (buffer: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(buffer)))
const bytes = (s: string) => new TextEncoder().encode(s)

export async function derivePin(pin: string, salt: string) {
  if (!validPin(pin)) throw new Error('Требуются четыре цифры')
  const key = await crypto.subtle.importKey('raw', bytes(pin), 'PBKDF2', false, ['deriveBits'])
  return encode(await crypto.subtle.deriveBits({
    name: 'PBKDF2', salt: bytes(salt), iterations, hash: 'SHA-256',
  }, key, 256))
}

type Entry = {
  format: 1
  revision: string
  failures: number
  verifier: string | null
}

async function checksum(id: string, entry: Entry) {
  // Detect accidental corruption, not malicious modifications by a profile owner.
  return encode(await crypto.subtle.digest('SHA-256', bytes(JSON.stringify([id, entry]))))
}

async function openDatabase() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(pinDatabase, 1)
    let blocked = false
    request.onupgradeneeded = () => request.result.createObjectStore(store)
    request.onerror = request.onblocked = () => {
      blocked = true
      reject(new Error('Хранилище PIN недоступно'))
    }
    request.onsuccess = () => {
      if (blocked) return request.result.close()
      request.result.onversionchange = () => request.result.close()
      resolve(request.result)
    }
  })
}

async function transaction(id: string, change?: { value: Entry; checksum: string } | null, expected?: Entry) {
  const db = await openDatabase()
  try {
    return await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(store, change === undefined ? 'readonly' : 'readwrite')
      const table = tx.objectStore(store)
      const request = table.get(id)
      let result: unknown
      request.onsuccess = () => {
        result = request.result
        if (change === undefined) return
        if (change === null) {
          table.delete(id)
          return
        }
        // Never reconstruct a lost/changed record from a stale PBKDF2 result.
        if (expected ? JSON.stringify(request.result?.value) !== JSON.stringify(expected)
          : request.result !== undefined) {
          tx.abort()
          return
        }
        table.put(change, id)
      }
      tx.oncomplete = () => resolve(result)
      tx.onabort = () => reject(new Error('Не удалось сохранить PIN'))
    })
  } finally {
    db.close()
  }
}

async function read(id: string) {
  const record = await transaction(id) as { value: Entry; checksum: string } | undefined
  if (record === undefined) return null
  const e = record.value
  if (e.format !== 1 || typeof e.revision !== 'string' || e.revision.length !== 24 ||
      !Number.isInteger(e.failures) || e.failures < 0 || e.failures >= maxAttempts ||
      (e.verifier === null ? e.failures !== 0 : typeof e.verifier !== 'string' || e.verifier.length !== 44) ||
      record.checksum !== await checksum(id, e)) throw new Error('Запись PIN повреждена')
  return e
}

async function write(id: string, value: Entry, expected?: Entry) {
  await transaction(id, { value, checksum: await checksum(id, value) }, expected)
}

// Web Locks serialize the whole read/derive/update sequence across tabs.
// No IndexedDB transaction is held across an asynchronous crypto operation.
function serialized<T>(task: () => Promise<T>) {
  return navigator.locks.request(pinDatabase, { signal: AbortSignal.timeout(8000) }, task)
}

export function pinSupported() {
  try {
    return Boolean(window.indexedDB && navigator.locks && crypto.subtle &&
      window.BroadcastChannel && AbortSignal.timeout)
  } catch {
    return false
  }
}

export function inspectPin(id: string) {
  return serialized(() => read(id))
}

export function savePin(id: string, pin: string | null) {
  return serialized(async () => {
    if (await read(id)) throw new Error('Требуется новый вход')
    // A fresh 128-bit random salt also identifies this enrollment.
    const revision = encode(crypto.getRandomValues(new Uint8Array(16)).buffer)
    const verifier = pin === null ? null : await derivePin(pin, revision)
    await write(id, { format: 1, revision, failures: 0, verifier })
    return revision
  })
}

export function tryPin(id: string, revision: string, pin: string) {
  return serialized(async () => {
    const entry = await read(id)
    if (!entry?.verifier || entry.revision !== revision) throw new Error('Повторите вход')
    const match = await derivePin(pin, revision) === entry.verifier
    const failures = match ? 0 : entry.failures + 1
    if (failures >= maxAttempts) {
      // Missing enrollment always requires password. Persist this before releasing the lock.
      await transaction(id, null)
    } else {
      await write(id, { ...entry, failures }, entry)
    }
    return failures
  })
}

export async function removePin(id: string) {
  const remove = () => transaction(id, null)
  try {
    await serialized(remove)
  } catch {
    // Cleanup is also needed when Web Locks became unavailable.
    await remove().catch(() => undefined)
  }
}
