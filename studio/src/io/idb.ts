// Tiny IndexedDB key-value wrapper. Stores: kv (folder handle), local (album copies), cache (thumbnails/previews).
type Store = 'kv' | 'local' | 'cache'

let dbp: Promise<IDBDatabase> | null = null

function db(): Promise<IDBDatabase> {
  return (dbp ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('photobook-studio', 1)
    req.onupgradeneeded = () => {
      for (const s of ['kv', 'local', 'cache']) req.result.createObjectStore(s)
    }
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  }))
}

function tx<T>(store: Store, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(store, mode)
        const req = fn(t.objectStore(store))
        t.oncomplete = () => resolve(req.result)
        t.onerror = () => reject(t.error)
        t.onabort = () => reject(t.error)
      }),
  )
}

export const idbGet = <T>(store: Store, key: string) => tx<T | undefined>(store, 'readonly', (s) => s.get(key))
export const idbSet = (store: Store, key: string, value: unknown) => tx(store, 'readwrite', (s) => s.put(value, key)).then(() => undefined)
export const idbDel = (store: Store, key: string) => tx(store, 'readwrite', (s) => s.delete(key)).then(() => undefined)
