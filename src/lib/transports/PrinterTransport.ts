/**
 * PrinterTransport Interface
 * Memisahkan jalur komunikasi fisik (BLE, RawBT Bridge, Local Agent, Browser)
 * dari renderer bahasa printer (TSPL Hybrid / ESC/POS).
 * Browser tidak diberi tanggung jawab menangani Bluetooth Classic SPP secara langsung.
 */

export type TransportType = 'bluetooth_ble' | 'rawbt' | 'browser';

export interface TransportStatus {
  connected: boolean;
  id?: string;
  name: string;
  transportType: TransportType;
}

export interface PrinterTransport {
  readonly type: TransportType;
  isSupported(): boolean;
  getStatus(): TransportStatus;
  connect(): Promise<TransportStatus>;
  disconnect(): Promise<void>;
  send(
    payload: Uint8Array,
    onProgress?: (sentBytes: number, totalBytes: number) => void
  ): Promise<void>;
}
