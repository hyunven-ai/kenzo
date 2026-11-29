'use client';

import { useState, useEffect } from 'react';
import { AuthUser } from '@/lib/types';
import { getRoleLabel } from '@/lib/auth';
import { getOfflineSales, syncPendingSalesToNeon } from '@/lib/db';
import { getConnectionState, ConnectionState, verifyConnectionHeartbeat } from '@/lib/connectionManager';
import { getOutboxPendingCount, syncOutboxToNeon } from '@/lib/syncEngine';
import { promptPwaInstall } from '@/components/pwa/PwaManager';

interface HeaderProps {
  user: AuthUser;
  isDarkMode: boolean;
  onToggleDarkMode: () => void;
  onToggleSidebar: () => void;
  onLogout: () => void;
}

export default function Header({ user, isDarkMode, onToggleDarkMode, onToggleSidebar, onLogout }: HeaderProps) {
  const [connState, setConnState] = useState<ConnectionState>('online');
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [canInstallPwa, setCanInstallPwa] = useState(false);

  useEffect(() => {
    const handleCanInstall = (e: any) => {
      setCanInstallPwa(e.detail?.canInstall ?? true);
    };
    window.addEventListener('pwa_can_install', handleCanInstall);

    const checkStatus = async () => {
      const state = getConnectionState();
      setConnState(state);

      const salesPending = getOfflineSales().filter(s => !s.synced).length;
      const outboxPending = await getOutboxPendingCount().catch(() => 0);
      const totalPending = salesPending + outboxPending;
      setPendingCount(totalPending);

      // Jika koneksi sehat dan ada antrean pending, sinkronkan otomatis di latar belakang
      if (state === 'online' && totalPending > 0 && !syncing) {
        syncPendingSalesToNeon().catch(() => {});
      }
    };

    checkStatus();
    window.addEventListener('online', checkStatus);
    window.addEventListener('offline', checkStatus);
    window.addEventListener('connection_state_changed', checkStatus);
    window.addEventListener('offline_sales_synced', checkStatus);
    window.addEventListener('offline_sync_updated', checkStatus);
    const interval = setInterval(checkStatus, 4000);

    return () => {
      window.removeEventListener('pwa_can_install', handleCanInstall);
      window.removeEventListener('online', checkStatus);
      window.removeEventListener('offline', checkStatus);
      window.removeEventListener('connection_state_changed', checkStatus);
      window.removeEventListener('offline_sales_synced', checkStatus);
      window.removeEventListener('offline_sync_updated', checkStatus);
      clearInterval(interval);
    };
  }, [syncing]);

  const handleManualSync = async () => {
    setSyncing(true);
    try {
      const alive = await verifyConnectionHeartbeat();
      if (alive) {
        await syncOutboxToNeon(true);
        await syncPendingSalesToNeon();
      }
      const salesPending = getOfflineSales().filter(s => !s.synced).length;
      const outboxPending = await getOutboxPendingCount().catch(() => 0);
      setPendingCount(salesPending + outboxPending);
      setConnState(getConnectionState());
    } catch {
      // ignore
    } finally {
      setSyncing(false);
    }
  };

  return (
    <header className="app-header">
      <div className="header-left">
        <button className="header-toggle" onClick={onToggleSidebar} title="Toggle Sidebar">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <line x1="3" y1="6" x2="21" y2="6" />
            <line x1="3" y1="12" x2="21" y2="12" />
            <line x1="3" y1="18" x2="21" y2="18" />
          </svg>
        </button>
        <span className="header-title">Kasir Pintar</span>
      </div>

      <div className="header-right">
        {/* PWA Install Button */}
        {canInstallPwa && (
          <button
            className="btn btn-secondary btn-sm header-install-btn"
            onClick={promptPwaInstall}
            title="Install Kenzo POS ke Komputer / HP (Bisa buka tanpa internet)"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 4,
              padding: '4px 10px',
              fontSize: 12,
              fontWeight: 600,
              background: 'rgba(37, 99, 235, 0.1)',
              borderColor: '#3b82f6',
              color: '#3b82f6',
              cursor: 'pointer',
              whiteSpace: 'nowrap',
            }}
          >
            <span>📲</span>
            <span>Install<span className="header-mobile-hide"> App</span></span>
          </button>
        )}

        {/* Neon DB / Lie-Fi / Offline Status Badge */}
        {connState === 'online' ? (
          <div
            className="badge badge-success header-status-badge"
            style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, padding: '4px 10px', whiteSpace: 'nowrap' }}
            title="Database Neon Cloud Terhubung"
          >
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#10b981', display: 'inline-block', flexShrink: 0 }} />
            <span><span className="header-mobile-hide">Neon </span>Online</span>
          </div>
        ) : connState === 'lie_fi' ? (
          <div
            className="badge badge-warning header-status-badge"
            style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, padding: '4px 10px', whiteSpace: 'nowrap', cursor: 'pointer' }}
            title="Wi-Fi/Jaringan terbatas (Lie-Fi) - Mode Lokal aktif sementara agar kasir tetap cepat"
            onClick={() => verifyConnectionHeartbeat().then(() => setConnState(getConnectionState()))}
          >
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#f59e0b', display: 'inline-block', flexShrink: 0 }} />
            <span><span className="header-mobile-hide">Jaringan </span>Terbatas</span>
          </div>
        ) : (
          <div
            className="badge badge-error header-status-badge"
            style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 12, padding: '4px 10px', whiteSpace: 'nowrap' }}
            title="Internet terputus - transaksi & stok disimpan aman di IndexedDB lokal"
          >
            <span style={{ width: 7, height: 7, borderRadius: '50%', background: '#ef4444', display: 'inline-block', flexShrink: 0 }} />
            <span>Offline<span className="header-mobile-hide"> (Lokal)</span></span>
          </div>
        )}

        {/* Sync Button if there are pending offline items/sales */}
        {pendingCount > 0 && (
          <button
            className="btn btn-warning btn-sm"
            style={{ padding: '4px 10px', fontSize: 12, fontWeight: 600, whiteSpace: 'nowrap' }}
            onClick={handleManualSync}
            disabled={syncing || connState === 'offline'}
            title="Ada antrean transaksi / stok offline yang belum disinkronkan ke Neon DB"
          >
            {syncing ? 'Sync...' : `🔄 Sync (${pendingCount})`}
          </button>
        )}

        <div className="header-user-btn">
          <div className="header-avatar">
            {user.nama_lengkap.charAt(0).toUpperCase()}
          </div>
          <span>{user.nama_lengkap}</span>
          <span style={{ fontSize: 11, opacity: 0.75 }}>({getRoleLabel(user.role)})</span>
        </div>

        <button className="header-theme-btn" onClick={onToggleDarkMode} title={isDarkMode ? "Light Mode" : "Dark Mode"}>
          {isDarkMode ? (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="5" />
              <line x1="12" y1="1" x2="12" y2="3" />
              <line x1="12" y1="21" x2="12" y2="23" />
              <line x1="4.22" y1="4.22" x2="5.64" y2="5.64" />
              <line x1="18.36" y1="18.36" x2="19.78" y2="19.78" />
              <line x1="1" y1="12" x2="3" y2="12" />
              <line x1="21" y1="12" x2="23" y2="12" />
              <line x1="4.22" y1="19.78" x2="5.64" y2="18.36" />
              <line x1="18.36" y1="5.64" x2="19.78" y2="4.22" />
            </svg>
          ) : (
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" />
            </svg>
          )}
        </button>

        <button className="header-logout-btn" onClick={onLogout} title="Logout">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
            <polyline points="16 17 21 12 16 7" />
            <line x1="21" y1="12" x2="9" y2="12" />
          </svg>
        </button>
      </div>
    </header>
  );
}
