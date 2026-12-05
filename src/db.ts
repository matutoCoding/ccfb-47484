// IndexedDB 极简封装,Promise 化,无第三方依赖

const DB_NAME = 'cave-survey-db';
const DB_VERSION = 1;

export const STORES = {
  caves: 'caves',
  batches: 'batches',
  shots: 'shots',
  adjustments: 'adjustments',
  plans: 'plans',
  drawings: 'drawings',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.caves)) db.createObjectStore(STORES.caves, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(STORES.batches)) {
        const s = db.createObjectStore(STORES.batches, { keyPath: 'id' });
        s.createIndex('caveId', 'caveId');
      }
      if (!db.objectStoreNames.contains(STORES.shots)) {
        const s = db.createObjectStore(STORES.shots, { keyPath: 'id' });
        s.createIndex('batchId', 'batchId');
        s.createIndex('caveId', 'caveId');
      }
      if (!db.objectStoreNames.contains(STORES.adjustments)) {
        db.createObjectStore(STORES.adjustments, { keyPath: 'caveId' });
      }
      if (!db.objectStoreNames.contains(STORES.plans)) {
        const s = db.createObjectStore(STORES.plans, { keyPath: 'id' });
        s.createIndex('caveId', 'caveId');
      }
      if (!db.objectStoreNames.contains(STORES.drawings)) {
        const s = db.createObjectStore(STORES.drawings, { keyPath: 'id' });
        s.createIndex('caveId', 'caveId');
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result as T);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const idb = {
  async put<T>(store: string, value: T): Promise<T> {
    await tx(store, 'readwrite', (s) => s.put(value));
    return value;
  },

  async bulkPut<T>(store: string, values: T[]): Promise<void> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, 'readwrite');
      const s = t.objectStore(store);
      for (const v of values) s.put(v);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },

  get<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
    return tx<T | undefined>(store, 'readonly', (s) => s.get(key));
  },

  getAll<T>(store: string): Promise<T[]> {
    return tx<T[]>(store, 'readonly', (s) => s.getAll());
  },

  async getAllByIndex<T>(store: string, index: string, value: IDBValidKey): Promise<T[]> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, 'readonly');
      const req = t.objectStore(store).index(index).getAll(value);
      req.onsuccess = () => resolve(req.result as T[]);
      req.onerror = () => reject(req.error);
    });
  },

  async delete(store: string, key: IDBValidKey): Promise<void> {
    await tx(store, 'readwrite', (s) => s.delete(key));
  },

  async bulkDelete(store: string, keys: IDBValidKey[]): Promise<void> {
    const db = await openDb();
    return new Promise((resolve, reject) => {
      const t = db.transaction(store, 'readwrite');
      const s = t.objectStore(store);
      for (const k of keys) s.delete(k);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },

  async clear(store: string): Promise<void> {
    await tx(store, 'readwrite', (s) => s.clear());
  },
};

export function uid(prefix = 'id'): string {
  const rnd = (crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`);
  return `${prefix}_${rnd}`;
}
