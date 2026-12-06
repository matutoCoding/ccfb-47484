// IndexedDB 封装（Promise 化），所有业务数据本地持久化
const DB_NAME = 'cave-survey-db';
const DB_VERSION = 1;

const STORES = ['caves', 'batches', 'legs', 'adjustments', 'plans', 'drawings'] as const;
type StoreName = (typeof STORES)[number];

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of STORES) {
        if (!db.objectStoreNames.contains(name)) {
          const store = db.createObjectStore(name, { keyPath: 'id' });
          if (name === 'batches' || name === 'legs' || name === 'adjustments' || name === 'plans' || name === 'drawings') {
            store.createIndex('caveId', 'caveId', { unique: false });
          }
          if (name === 'legs') store.createIndex('batchId', 'batchId', { unique: false });
        }
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(store: StoreName, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, mode);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export const db = {
  async put<T extends { id: string }>(store: StoreName, value: T): Promise<void> {
    await tx(store, 'readwrite', (s) => s.put(value) as IDBRequest<IDBValidKey>);
  },

  async bulkPut<T extends { id: string }>(store: StoreName, values: T[]): Promise<void> {
    const database = await openDb();
    await new Promise<void>((resolve, reject) => {
      const t = database.transaction(store, 'readwrite');
      const s = t.objectStore(store);
      for (const v of values) s.put(v);
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    });
  },

  async get<T>(store: StoreName, id: string): Promise<T | undefined> {
    return tx(store, 'readonly', (s) => s.get(id) as IDBRequest<T | undefined>);
  },

  async all<T>(store: StoreName): Promise<T[]> {
    return tx(store, 'readonly', (s) => s.getAll() as IDBRequest<T[]>);
  },

  async byIndex<T>(store: StoreName, indexName: string, value: string): Promise<T[]> {
    const database = await openDb();
    return new Promise<T[]>((resolve, reject) => {
      const t = database.transaction(store, 'readonly');
      const req = t.objectStore(store).index(indexName).getAll(value);
      req.onsuccess = () => resolve(req.result as T[]);
      req.onerror = () => reject(req.error);
    });
  },

  async remove(store: StoreName, id: string): Promise<void> {
    await tx(store, 'readwrite', (s) => s.delete(id) as IDBRequest<undefined>);
  },

  async clear(store: StoreName): Promise<void> {
    await tx(store, 'readwrite', (s) => s.clear() as IDBRequest<undefined>);
  },
};

export const STORE_NAMES = STORES;
