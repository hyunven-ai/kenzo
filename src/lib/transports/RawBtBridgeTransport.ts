/**
 * RawBtBridgeTransport
 * Jalur komunikasi via aplikasi bridge Android (RawBT) untuk printer Bluetooth Classic SPP,
 * USB OTG, maupun Wi-Fi/LAN. Browser mendelegasikan transport SPP ke aplikasi native bridge.
 */

import { PrinterTransport, TransportStatus } from './PrinterTransport';

export class RawBtBridgeTransport implements PrinterTransport {
  readonly type = 'rawbt' as const;

  isSupported(): boolean {
    return typeof window !== 'undefined';
  }

  getStatus(): TransportStatus {
    return {
      connected: true,
      name: 'RawBT Android Bridge (SPP / USB / LAN)',
      transportType: this.type,
    };
  }

  async connect(): Promise<TransportStatus> {
    return this.getStatus();
  }

  async disconnect(): Promise<void> {
    // Bridge tidak memerlukan disconnect GATT
  }

  async send(
    payload: Uint8Array,
    onProgress?: (sentBytes: number, totalBytes: number) => void
  ): Promise<void> {
    if (typeof window === 'undefined') {
      throw new Error('RawBT hanya tersedia di lingkungan browser.');
    }

    let binary = '';
    const len = payload.byteLength;
    for (let i = 0; i < len; i++) {
      binary += String.fromCharCode(payload[i]);
    }
    const b64 = btoa(binary);

    if (onProgress) {
      onProgress(len, len);
    }

    window.location.href = `rawbt:data:application/octet-stream;base64,${b64}`;
  }
}
