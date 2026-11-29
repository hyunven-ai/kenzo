/**
 * Anti-Lie-Fi Connection Manager
 * Memantau konektivitas nyata ke /api/neon dengan mekanisme Circuit Breaker.
 * Mencegah aplikasi menunggu timeout berulang-ulang saat Wi-Fi terhubung tanpa internet (lie-fi).
 */

export type ConnectionState = 'online' | 'lie_fi' | 'offline';

const LIE_FI_COOLDOWN_MS = 15000; // 15 detik cooldown sebelum uji ulang jaringan

let currentState: ConnectionState =
  typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'online';
let lieFiUntilTimestamp = 0;

function emitConnectionState(next: ConnectionState) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(
    new CustomEvent('connection_state_changed', { detail: { state: next } })
  );
}

export function getConnectionState(): ConnectionState {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    currentState = 'offline';
    return 'offline';
  }
  if (currentState === 'lie_fi' && Date.now() >= lieFiUntilTimestamp) {
    return 'lie_fi';
  }
  return currentState;
}

/**
 * Apakah aplikasi sebaiknya mencoba request ke server Neon DB?
 * Mengembalikan false secara instan (0 ms) saat offline atau dalam masa cooldown lie-fi.
 */
export function shouldAttemptNetwork(): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    if (currentState !== 'offline') {
      currentState = 'offline';
      emitConnectionState('offline');
    }
    return false;
  }

  if (currentState === 'lie_fi' && Date.now() < lieFiUntilTimestamp) {
    return false;
  }

  return true;
}

export function reportNetworkSuccess(): void {
  lieFiUntilTimestamp = 0;
  if (currentState !== 'online') {
    currentState = 'online';
    emitConnectionState('online');
  }
}

export function reportNetworkFailure(): void {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    if (currentState !== 'offline') {
      currentState = 'offline';
      emitConnectionState('offline');
    }
    return;
  }

  lieFiUntilTimestamp = Date.now() + LIE_FI_COOLDOWN_MS;
  if (currentState !== 'lie_fi') {
    currentState = 'lie_fi';
    emitConnectionState('lie_fi');
  }
}

/**
 * Heartbeat ringan ke /api/neon?action=ping untuk memverifikasi internet benar-benar aktif.
 */
export async function verifyConnectionHeartbeat(): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    reportNetworkFailure();
    return false;
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2500);
    const res = await fetch('/api/neon?action=ping', {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    clearTimeout(timer);

    if (res.ok) {
      const json = await res.json().catch(() => null);
      if (json && json.ok) {
        reportNetworkSuccess();
        return true;
      }
    }
  } catch {
    // Gagal ping -> masih lie-fi / offline
  }

  reportNetworkFailure();
  return false;
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    lieFiUntilTimestamp = 0;
    verifyConnectionHeartbeat().catch(() => {});
  });
  window.addEventListener('offline', () => {
    currentState = 'offline';
    emitConnectionState('offline');
  });
}
