/**
 * WebBluetoothTransport
 * Jalur komunikasi Bluetooth Low Energy (BLE GATT) melalui Chrome Web Bluetooth API.
 * Catatan: Hanya untuk printer BLE GATT. Bluetooth Classic SPP ditangani via RawBtBridgeTransport.
 */

import { PrinterTransport, TransportStatus } from './PrinterTransport';
import { isWebBluetoothSupported, THERMAL_PRINTER_SERVICES } from '../bluetoothPrinter';
import { getLabelPrinterSettings, saveLabelPrinterSettings } from '../labelPrinterSettings';

export class WebBluetoothTransport implements PrinterTransport {
  readonly type = 'bluetooth_ble' as const;

  private device: any = null;
  private characteristic: any = null;

  isSupported(): boolean {
    return isWebBluetoothSupported();
  }

  getStatus(): TransportStatus {
    const settings = getLabelPrinterSettings();
    const isConnected = Boolean(
      this.device &&
      this.device.gatt &&
      this.device.gatt.connected &&
      this.characteristic
    );

    if (this.device) {
      return {
        connected: isConnected,
        id: this.device.id || '',
        name: this.device.name || settings.printerName || 'Printer Label Bluetooth',
        transportType: this.type,
      };
    }

    return {
      connected: false,
      id: settings.printerId || '',
      name: settings.printerName || 'Printer Label Bluetooth',
      transportType: this.type,
    };
  }

  async connect(): Promise<TransportStatus> {
    if (!this.isSupported()) {
      throw new Error('Browser ini belum mendukung Web Bluetooth. Gunakan Google Chrome di Android/PC atau pilih RawBT Bridge.');
    }

    const bluetooth = (navigator as any).bluetooth;
    const device = await bluetooth.requestDevice({
      acceptAllDevices: true,
      optionalServices: THERMAL_PRINTER_SERVICES,
    });

    if (!device) {
      throw new Error('Tidak ada perangkat printer yang dipilih.');
    }

    this.device = device;
    device.addEventListener('gattserverdisconnected', () => {
      this.characteristic = null;
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new Event('label-printer-status-changed'));
      }
    });

    const server = await device.gatt.connect();

    let writableChar: any = null;
    for (const serviceUuid of THERMAL_PRINTER_SERVICES) {
      try {
        const service = await server.getPrimaryService(serviceUuid);
        if (service) {
          const characteristics = await service.getCharacteristics();
          for (const char of characteristics) {
            const props = char.properties;
            if (props.write || props.writeWithoutResponse) {
              writableChar = char;
              break;
            }
          }
        }
      } catch {
        // Lanjut ke service berikutnya
      }
      if (writableChar) break;
    }

    if (!writableChar) {
      try {
        const allServices = await server.getPrimaryServices();
        for (const service of allServices) {
          try {
            const characteristics = await service.getCharacteristics();
            for (const char of characteristics) {
              const props = char.properties;
              if (props.write || props.writeWithoutResponse) {
                writableChar = char;
                break;
              }
            }
          } catch {}
          if (writableChar) break;
        }
      } catch {}
    }

    if (!writableChar) {
      throw new Error('Tidak dapat menemukan saluran cetak (write characteristic) pada printer BLE ini.');
    }

    this.characteristic = writableChar;

    const printerName = device.name || 'Printer Label Bluetooth';
    const printerId = device.id || '';

    saveLabelPrinterSettings({
      printerName,
      printerId,
      connectionType: 'bluetooth_ble',
    });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('label-printer-status-changed'));
    }

    return {
      connected: true,
      id: printerId,
      name: printerName,
      transportType: this.type,
    };
  }

  async disconnect(): Promise<void> {
    if (this.device && this.device.gatt && this.device.gatt.connected) {
      this.device.gatt.disconnect();
    }
    this.device = null;
    this.characteristic = null;
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event('label-printer-status-changed'));
    }
  }

  async send(
    payload: Uint8Array,
    onProgress?: (sentBytes: number, totalBytes: number) => void
  ): Promise<void> {
    if (!this.characteristic || !this.device || !this.device.gatt || !this.device.gatt.connected) {
      throw new Error('Printer label Bluetooth belum terhubung. Silakan hubungkan printer terlebih dahulu.');
    }

    const CHUNK_SIZE = 100;
    for (let offset = 0; offset < payload.length; offset += CHUNK_SIZE) {
      const chunk = payload.slice(offset, offset + CHUNK_SIZE);
      if (this.characteristic.writeValueWithoutResponse) {
        await this.characteristic.writeValueWithoutResponse(chunk);
      } else {
        await this.characteristic.writeValue(chunk);
      }

      if (onProgress) {
        onProgress(Math.min(offset + CHUNK_SIZE, payload.length), payload.length);
      }

      // Jeda aman antar paket BLE untuk mencegah buffer overflow
      await new Promise(resolve => setTimeout(resolve, 15));
    }
  }
}
