'use client';

import React, { useState, useEffect } from 'react';

export default function NetworkStatusBanner() {
  const [isOnline, setIsOnline] = useState(true);
  const [isSlow, setIsSlow] = useState(false);
  const [dismissedOffline, setDismissedOffline] = useState(false);
  const [dismissedSlow, setDismissedSlow] = useState(false);

  useEffect(() => {
    // 1. Initial check
    if (typeof navigator !== 'undefined') {
      setIsOnline(navigator.onLine);
    }

    // 2. Listen to online / offline events
    const handleOnline = () => {
      setIsOnline(true);
      setIsSlow(false);
      setDismissedOffline(false);
    };

    const handleOffline = () => {
      setIsOnline(false);
      setDismissedOffline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    // 3. Network speed / RTT latency detector (State 5: Slow Network)
    const checkSpeed = () => {
      if (typeof navigator !== 'undefined' && (navigator as any).connection) {
        const conn = (navigator as any).connection;
        // If effectiveType is 2g or rtt > 1500ms
        if (conn.effectiveType === '2g' || conn.effectiveType === 'slow-2g' || conn.rtt > 1800) {
          setIsSlow(true);
        } else {
          setIsSlow(false);
        }
      }
    };

    checkSpeed();
    if (typeof navigator !== 'undefined' && (navigator as any).connection) {
      (navigator as any).connection.addEventListener('change', checkSpeed);
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (typeof navigator !== 'undefined' && (navigator as any).connection) {
        (navigator as any).connection.removeEventListener('change', checkSpeed);
      }
    };
  }, []);

  // State 4: No Internet Banner (compact, dismissible, never blocks content)
  if (!isOnline && !dismissedOffline) {
    return (
      <div
        className="network-banner offline-banner"
        style={{
          width: '100%',
          background: 'rgba(217, 119, 6, 0.95)',
          color: '#ffffff',
          padding: '7px 14px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '8px',
          fontSize: '12px',
          fontWeight: 500,
          borderBottom: '1px solid rgba(255,255,255,0.15)',
          flexShrink: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 200 }}>
          <span style={{ fontSize: '14px' }}>📡</span>
          <span>
            <strong>Mode Offline Aktif:</strong> Transaksi kasir &amp; stok tetap berjalan dari IndexedDB lokal dan otomatis sinkron saat online.
          </span>
        </div>
        <button
          type="button"
          onClick={() => setDismissedOffline(true)}
          style={{
            background: 'rgba(0,0,0,0.2)',
            border: 'none',
            color: '#fff',
            cursor: 'pointer',
            padding: '3px 8px',
            borderRadius: '4px',
            fontSize: '11px',
            fontWeight: 600,
          }}
        >
          Tutup ✕
        </button>
      </div>
    );
  }

  // State 5: Slow Network Banner (shows real progress and offers a lighter path)
  if (isSlow && !dismissedSlow) {
    return (
      <div
        className="network-banner slow-network-banner"
        style={{
          background: '#0284c7',
          color: '#ffffff',
          padding: '9px 16px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          fontSize: '13px',
          boxShadow: '0 2px 8px rgba(0,0,0,0.15)',
          zIndex: 9999,
          position: 'sticky',
          top: 0,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <span style={{ fontSize: '16px' }}>⚡</span>
          <span>
            <strong>Koneksi Internet Lambat Terdeteksi:</strong> Aplikasi tetap responsif menggunakan cache lokal di perangkat Anda.
          </span>
        </div>
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
          <button
            type="button"
            onClick={() => setDismissedSlow(true)}
            style={{
              background: 'rgba(255,255,255,0.2)',
              border: 'none',
              color: '#ffffff',
              padding: '3px 10px',
              borderRadius: '4px',
              cursor: 'pointer',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            Tutup
          </button>
        </div>
      </div>
    );
  }

  return null;
}

