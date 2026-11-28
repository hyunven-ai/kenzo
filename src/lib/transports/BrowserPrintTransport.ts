/**
 * BrowserPrintTransport
 * Jalur fallback menggunakan dialog cetak native browser (PC / Driver Windows).
 */

import { PrinterTransport, TransportStatus } from './PrinterTransport';

export class BrowserPrintTransport implements PrinterTransport {
  readonly type = 'browser' as const;

  isSupported(): boolean {
    return typeof window !== 'undefined' && typeof window.print === 'function';
  }

  getStatus(): TransportStatus {
    return {
      connected: this.isSupported(),
      name: 'Dialog Cetak Browser / Driver PC',
      transportType: this.type,
    };
  }

  async connect(): Promise<TransportStatus> {
    return this.getStatus();
  }

  async disconnect(): Promise<void> {
    // Tidak ada koneksi persisten
  }

  async send(
    _payload: Uint8Array,
    onProgress?: (sentBytes: number, totalBytes: number) => void
  ): Promise<void> {
    if (typeof window === 'undefined') {
      throw new Error('Dialog cetak hanya tersedia di browser.');
    }
    await new Promise(resolve => setTimeout(resolve, 150));
    window.print();
    if (onProgress) {
      onProgress(100, 100);
    }
  }
}
