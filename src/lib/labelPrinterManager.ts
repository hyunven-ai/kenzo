/**
 * Label Printer Dispatcher & Manager
 * Manages Bluetooth BLE connection, RawBT intents, and label print jobs
 */

import { getLabelPrinterSettings, saveLabelPrinterSettings, LabelPrinterSettings } from './labelPrinterSettings';
import { BarcodeLabelSettings } from './barcodeSettings';
import { LabelPrintItem } from '@/components/ui/PrintBarcodeLabel';
import { buildTsplLabelCommands, buildTsplTestLabel } from './tspl';
import { isWebBluetoothSupported, THERMAL_PRINTER_SERVICES } from './bluetoothPrinter';

export interface LabelPrintResult {
  success: boolean;
  method: 'bluetooth_ble' | 'rawbt' | 'browser' | 'none';
  message: string;
  error?: string;
}

export interface LabelBluetoothInfo {
  id: string;
  name: string;
  connected: boolean;
}

// Module-level singleton for active label printer connection
let labelDevice: any = null;
let labelCharacteristic: any = null;

export function getActiveLabelBluetoothPrinter(): LabelBluetoothInfo | null {
  if (typeof window === 'undefined') return null;
  const isConnected = Boolean(labelDevice && labelDevice.gatt && labelDevice.gatt.connected && labelCharacteristic);
  const settings = getLabelPrinterSettings();

  if (labelDevice) {
    return {
      id: labelDevice.id,
      name: labelDevice.name || settings.printerName || 'Printer Label Bluetooth',
      connected: isConnected,
    };
  }

  if (settings.printerName && settings.printerId) {
    return {
      id: settings.printerId,
      name: settings.printerName,
      connected: false,
    };
  }

  return null;
}

/**
 * Scan and connect to Bluetooth thermal label printer via Web Bluetooth
 */
export async function connectLabelBluetoothPrinter(): Promise<LabelBluetoothInfo> {
  if (!isWebBluetoothSupported()) {
    throw new Error('Browser ini belum mendukung Web Bluetooth. Silakan gunakan Google Chrome di Android atau PC.');
  }

  const bluetooth = (navigator as any).bluetooth;
  const device = await bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: THERMAL_PRINTER_SERVICES,
  });

  if (!device) {
    throw new Error('Tidak ada perangkat printer yang dipilih.');
  }

  labelDevice = device;

  device.addEventListener('gattserverdisconnected', () => {
    labelCharacteristic = null;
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
      // Continue next service
    }
    if (writableChar) break;
  }

  // Fallback: search all primary services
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
    throw new Error('Tidak dapat menemukan saluran cetak (write characteristic) pada printer label ini.');
  }

  labelCharacteristic = writableChar;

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
    id: printerId,
    name: printerName,
    connected: true,
  };
}

/**
 * Disconnect active Bluetooth label printer
 */
export async function disconnectLabelBluetoothPrinter(): Promise<void> {
  if (labelDevice && labelDevice.gatt && labelDevice.gatt.connected) {
    labelDevice.gatt.disconnect();
  }
  labelDevice = null;
  labelCharacteristic = null;
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('label-printer-status-changed'));
  }
}

/**
 * Send raw binary bytes to Bluetooth label printer with safe packet chunking
 */
export async function sendRawLabelBluetooth(
  data: Uint8Array,
  onProgress?: (sentBytes: number, totalBytes: number) => void
): Promise<void> {
  if (!labelCharacteristic || !labelDevice || !labelDevice.gatt || !labelDevice.gatt.connected) {
    if (labelDevice && labelDevice.gatt) {
      await connectLabelBluetoothPrinter();
    } else {
      throw new Error('Printer label Bluetooth belum terhubung. Silakan hubungkan printer terlebih dahulu.');
    }
  }

  if (!labelCharacteristic) {
    throw new Error('Saluran cetak printer label tidak tersedia.');
  }

  const CHUNK_SIZE = 100;
  for (let offset = 0; offset < data.length; offset += CHUNK_SIZE) {
    const chunk = data.slice(offset, offset + CHUNK_SIZE);
    if (labelCharacteristic.writeValueWithoutResponse) {
      await labelCharacteristic.writeValueWithoutResponse(chunk);
    } else {
      await labelCharacteristic.writeValue(chunk);
    }

    if (onProgress) {
      onProgress(Math.min(offset + CHUNK_SIZE, data.length), data.length);
    }

    // Delay between packets to avoid buffer overflow on portable printer
    await new Promise(resolve => setTimeout(resolve, 15));
  }
}

/**
 * Execute thermal label printing across available engines (Bluetooth BLE, RawBT, or Browser)
 */
export async function executeLabelPrintJob(
  items: LabelPrintItem[],
  labelSettings: BarcodeLabelSettings,
  customPrinterSettings?: LabelPrinterSettings,
  onProgress?: (progressPct: number) => void
): Promise<LabelPrintResult> {
  const printerSettings = customPrinterSettings || getLabelPrinterSettings();
  const method = printerSettings.connectionType || 'bluetooth_ble';

  // 1. Direct Web Bluetooth BLE
  if (method === 'bluetooth_ble' && isWebBluetoothSupported()) {
    const activeInfo = getActiveLabelBluetoothPrinter();
    if (activeInfo && activeInfo.connected) {
      try {
        const rawBytes = buildTsplLabelCommands(items, labelSettings, {
          density: printerSettings.density,
          speed: printerSettings.speed,
          gapMm: printerSettings.gapMm,
          sensorType: printerSettings.sensorType,
          printEngine: printerSettings.printEngine || 'graphic_hd',
        });

        await sendRawLabelBluetooth(rawBytes, (sent, total) => {
          if (onProgress) {
            onProgress(Math.round((sent / total) * 100));
          }
        });

        return {
          success: true,
          method: 'bluetooth_ble',
          message: `Berhasil mencetak ${items.length} item ke ${activeInfo.name}!`,
        };
      } catch (err: any) {
        return {
          success: false,
          method: 'bluetooth_ble',
          message: 'Gagal mengirim data label ke printer Bluetooth.',
          error: err.message,
        };
      }
    }
  }

  // 2. RawBT Android Scheme
  if (method === 'rawbt') {
    try {
      const rawBytes = buildTsplLabelCommands(items, labelSettings, {
        density: printerSettings.density,
        speed: printerSettings.speed,
        gapMm: printerSettings.gapMm,
        sensorType: printerSettings.sensorType,
        printEngine: printerSettings.printEngine || 'graphic_hd',
      });

      // Encode as Base64 for RawBT Intent
      let binary = '';
      const len = rawBytes.byteLength;
      for (let i = 0; i < len; i++) {
        binary += String.fromCharCode(rawBytes[i]);
      }
      const b64 = btoa(binary);

      if (typeof window !== 'undefined') {
        window.location.href = `rawbt:data:application/octet-stream;base64,${b64}`;
        return {
          success: true,
          method: 'rawbt',
          message: 'Data label berhasil dikirim ke aplikasi RawBT Android.',
        };
      }
    } catch (err: any) {
      return {
        success: false,
        method: 'rawbt',
        message: 'Gagal mengirim ke RawBT.',
        error: err.message,
      };
    }
  }

  // 3. Browser Print Fallback
  if (typeof window !== 'undefined') {
    try {
      await new Promise(resolve => setTimeout(resolve, 200));
      window.print();
      return {
        success: true,
        method: 'browser',
        message: 'Membuka dialog cetak browser.',
      };
    } catch (err: any) {
      return {
        success: false,
        method: 'browser',
        message: 'Gagal membuka dialog cetak browser.',
        error: err.message,
      };
    }
  }

  return {
    success: false,
    method: 'none',
    message: 'Tidak ada metode pencetakan label yang tersedia.',
  };
}

/**
 * Execute a test label print (1 sample label)
 */
export async function executeTestLabelPrint(
  labelSettings: BarcodeLabelSettings,
  customPrinterSettings?: LabelPrinterSettings
): Promise<LabelPrintResult> {
  const printerSettings = customPrinterSettings || getLabelPrinterSettings();
  const activeInfo = getActiveLabelBluetoothPrinter();

  if (activeInfo && activeInfo.connected) {
    try {
      const rawBytes = buildTsplTestLabel(labelSettings, {
        density: printerSettings.density,
        speed: printerSettings.speed,
        gapMm: printerSettings.gapMm,
        sensorType: printerSettings.sensorType,
        printEngine: printerSettings.printEngine || 'graphic_hd',
      });

      await sendRawLabelBluetooth(rawBytes);

      return {
        success: true,
        method: 'bluetooth_ble',
        message: `Tes cetak label berhasil dikirim ke ${activeInfo.name}!`,
      };
    } catch (err: any) {
      return {
        success: false,
        method: 'bluetooth_ble',
        message: 'Gagal melakukan tes cetak Bluetooth.',
        error: err.message,
      };
    }
  }

  // Fallback: trigger browser print with sample
  if (typeof window !== 'undefined') {
    window.print();
    return {
      success: true,
      method: 'browser',
      message: 'Membuka dialog cetak browser untuk tes label.',
    };
  }

  return {
    success: false,
    method: 'none',
    message: 'Printer label belum terhubung.',
  };
}
