/**
 * IndexedDB Offline Storage Wrapper (kenzo_pos_offline_v1)
 * Menyimpan ribuan data barang, cache master, dan antrean outbox secara asynchronous
 * tanpa batas ~5MB localStorage dan tanpa memblokir UI thread.
 */

import type { MsBarang } from './types';

const DB_NAME = 'kenzo_pos_offline_v1';
const DB_VERSION = 1;

export const STORE_BARANGS = 'barangs';
export const STORE_MASTER = 'master_cache';
export const STORE_OUTBOX = 'outbox';

export type OutboxAction =
  | 'createPenjualan'
  | 'createBarang'
  | 'updateBarang'
  | 'deleteBarang'
  | 'createBarangsBulk';

export interface OutboxEntry {
  client_tx_id: string;
  action: OutboxAction;
  payload: Record<string, unknown>;
  status: 'pending' | 'syncing' | 'failed';
  retryCount: number;
  lastError?: string;
  created_at: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function isIdbAvailable(): boolean {
  return typeof window !== 'undefined' && typeof window.indexedDB !== 'undefined';
}

export function openOfflineDb(): Promise<IDBDatabase> {
  if (!isIdbAvailable()) {
    return Promise.reject(new Error('IndexedDB tidak tersedia'));
  }
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;

      if (!db.objectStoreNames.contains(STORE_BARANGS)) {
        const barangStore = db.createObjectStore(STORE_BARANGS, { keyPath: 'id' });
        barangStore.createIndex('barcode', 'barcode', { unique: false });
        barangStore.createIndex('kategori', 'kategori', { unique: false });
      }

      if (!db.objectStoreNames.contains(STORE_MASTER)) {
        db.createObjectStore(STORE_MASTER, { keyPath: 'key' });
      }

      if (!db.objectStoreNames.contains(STORE_OUTBOX)) {
        const outboxStore = db.createObjectStore(STORE_OUTBOX, { keyPath: 'client_tx_id' });
        outboxStore.createIndex('status', 'status', { unique: false });
        outboxStore.createIndex('created_at', 'created_at', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      dbPromise = null;
      reject(request.error);
    };
  });

  return dbPromise;
}

function runTx<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>
): Promise<T> {
  return openOfflineDb().then(
    db =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeName, mode);
        const store = tx.objectStore(storeName);
        const req = fn(store);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      })
  );
}

// ============================================
// BARANGS STORE (IndexedDB)
// ============================================

export async function idbSaveBarangs(items: MsBarang[]): Promise<void> {
  if (!isIdbAvailable()) return;
  try {
    const db = await openOfflineDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_BARANGS, 'readwrite');
      const store = tx.objectStore(STORE_BARANGS);
      store.clear();
      for (const item of items) {
        if (item && item.id !== undefined) {
          store.put(item);
        }
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Abaikan error IDB agar tidak mengganggu alur utama
  }
}

export async function idbGetBarangs(kategori?: string): Promise<MsBarang[]> {
  if (!isIdbAvailable()) return [];
  try {
    const all = await runTx<MsBarang[]>(STORE_BARANGS, 'readonly', store => store.getAll());
    if (all.length === 0) {
      // Migrasi otomatis dari localStorage jika IDB masih kosong
      const migrated = await migrateLocalBarangsToIdb();
      if (migrated.length > 0) {
        return kategori && kategori !== 'semua'
          ? migrated.filter(b => b.kategori === kategori)
          : migrated;
      }
    }
    return kategori && kategori !== 'semua'
      ? all.filter(b => b.kategori === kategori)
      : all;
  } catch {
    return [];
  }
}

export async function idbUpsertBarang(item: MsBarang): Promise<void> {
  if (!isIdbAvailable()) return;
  try {
    await runTx(STORE_BARANGS, 'readwrite', store => store.put(item));
  } catch {
    // ignore
  }
}

export async function idbDeleteBarang(id: number): Promise<void> {
  if (!isIdbAvailable()) return;
  try {
    await runTx(STORE_BARANGS, 'readwrite', store => store.delete(id));
  } catch {
    // ignore
  }
}

async function migrateLocalBarangsToIdb(): Promise<MsBarang[]> {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem('local_ms_barang');
    if (!raw) return [];
    const parsed = JSON.parse(raw) as MsBarang[];
    if (Array.isArray(parsed) && parsed.length > 0) {
      await idbSaveBarangs(parsed);
      return parsed;
    }
  } catch {
    // ignore
  }
  return [];
}

// ============================================
// MASTER CACHE STORE
// ============================================

export async function idbSetMasterCache<T>(key: string, data: T): Promise<void> {
  if (!isIdbAvailable()) return;
  try {
    await runTx(STORE_MASTER, 'readwrite', store => store.put({ key, data, updated_at: Date.now() }));
  } catch {
    // ignore
  }
}

export async function idbGetMasterCache<T>(key: string): Promise<T | null> {
  if (!isIdbAvailable()) return null;
  try {
    const rec = await runTx<{ key: string; data: T } | undefined>(
      STORE_MASTER,
      'readonly',
      store => store.get(key)
    );
    return rec ? rec.data : null;
  } catch {
    return null;
  }
}

// ============================================
// UNIVERSAL OUTBOX STORE
// ============================================

export async function idbEnqueueOutbox(entry: OutboxEntry): Promise<void> {
  if (!isIdbAvailable()) return;
  await runTx(STORE_OUTBOX, 'readwrite', store => store.put(entry));
}

export async function idbGetAllOutbox(): Promise<OutboxEntry[]> {
  if (!isIdbAvailable()) return [];
  try {
    const all = await runTx<OutboxEntry[]>(STORE_OUTBOX, 'readonly', store => store.getAll());
    return all.sort((a, b) => a.created_at.localeCompare(b.created_at));
  } catch {
    return [];
  }
}

export async function idbUpdateOutboxEntry(entry: OutboxEntry): Promise<void> {
  if (!isIdbAvailable()) return;
  await runTx(STORE_OUTBOX, 'readwrite', store => store.put(entry));
}

export async function idbRemoveOutboxEntry(clientTxId: string): Promise<void> {
  if (!isIdbAvailable()) return;
  await runTx(STORE_OUTBOX, 'readwrite', store => store.delete(clientTxId));
}

export async function idbGetOutboxCount(): Promise<number> {
  if (!isIdbAvailable()) return 0;
  try {
    return await runTx<number>(STORE_OUTBOX, 'readonly', store => store.count());
  } catch {
    return 0;
  }
}
