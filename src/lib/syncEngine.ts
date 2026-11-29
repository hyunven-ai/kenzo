/**
 * Universal Outbox Sync Engine
 * Mengantrekan seluruh operasi tulis offline (Penjualan, Tambah/Edit/Hapus/Bulk Stok)
 * di IndexedDB dengan client_tx_id (Idempotency Key) dan sinkronisasi FIFO ke Neon DB.
 */

import {
  OutboxAction,
  OutboxEntry,
  idbEnqueueOutbox,
  idbGetAllOutbox,
  idbGetOutboxCount,
  idbRemoveOutboxEntry,
  idbUpdateOutboxEntry,
} from './offlineDb';
import { reportNetworkFailure, reportNetworkSuccess, verifyConnectionHeartbeat } from './connectionManager';

export function generateClientTxId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'tx-' + Date.now() + '-' + Math.random().toString(36).slice(2, 10);
}

function emitSyncUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('offline_sync_updated'));
    window.dispatchEvent(new Event('offline_sales_synced'));
  }
}

export async function enqueueOutboxAction(
  action: OutboxAction,
  payload: Record<string, unknown>,
  explicitTxId?: string
): Promise<OutboxEntry> {
  const entry: OutboxEntry = {
    client_tx_id: explicitTxId || generateClientTxId(),
    action,
    payload,
    status: 'pending',
    retryCount: 0,
    created_at: new Date().toISOString(),
  };
  await idbEnqueueOutbox(entry);
  emitSyncUpdated();
  return entry;
}

let activeSyncPromise: Promise<number> | null = null;

/**
 * Kirim seluruh antrean outbox di IndexedDB ke /api/neon secara berurutan (FIFO).
 */
export async function syncOutboxToNeon(forcePing = false): Promise<number> {
  if (typeof window === 'undefined') return 0;
  if (activeSyncPromise) return activeSyncPromise;

  activeSyncPromise = (async () => {
    const entries = await idbGetAllOutbox();
    if (entries.length === 0) return 0;

    if (forcePing || !navigator.onLine) {
      const alive = await verifyConnectionHeartbeat();
      if (!alive) return 0;
    }

    let syncedCount = 0;

    for (const entry of entries) {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 8000);

        const apiAction = entry.action === 'createPenjualan' ? 'syncPenjualan' : entry.action;
        const res = await fetch('/api/neon', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            action: apiAction,
            payload: { ...entry.payload, client_tx_id: entry.client_tx_id },
          }),
          signal: controller.signal,
        });
        clearTimeout(timer);

        if (res.ok) {
          const json = await res.json().catch(() => null);
          if (json && json.ok) {
            reportNetworkSuccess();
            await idbRemoveOutboxEntry(entry.client_tx_id);
            syncedCount++;
            continue;
          }
        }

        // Server menolak atau error 5xx
        await idbUpdateOutboxEntry({
          ...entry,
          status: 'failed',
          retryCount: entry.retryCount + 1,
          lastError: `HTTP ${res.status}`,
        });
      } catch (err) {
        reportNetworkFailure();
        await idbUpdateOutboxEntry({
          ...entry,
          status: 'failed',
          retryCount: entry.retryCount + 1,
          lastError: err instanceof Error ? err.message : 'Network error',
        });
        // Hentikan loop FIFO jika jaringan terputus agar urutan tetap terjaga
        break;
      }
    }

    if (syncedCount > 0) {
      emitSyncUpdated();
    }
    return syncedCount;
  })();

  try {
    return await activeSyncPromise;
  } finally {
    activeSyncPromise = null;
  }
}

export async function getOutboxPendingCount(): Promise<number> {
  return idbGetOutboxCount();
}
