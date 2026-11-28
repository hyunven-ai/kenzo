/**
 * Label Printer Dispatcher & Manager
 * Mengorkestrasi Label Renderer (TsplHybridRenderer / Bitmap / TSPL)
 * dengan jalur komunikasi melalui interface PrinterTransport
 * (WebBluetoothTransport, RawBtBridgeTransport, BrowserPrintTransport).
 */

import { getLabelPrinterSettings, LabelPrinterSettings } from './labelPrinterSettings';
import { BarcodeLabelSettings } from './barcodeSettings';
import { LabelPrintItem } from '@/components/ui/PrintBarcodeLabel';
import { buildTsplLabelCommands, buildTsplTestLabel } from './tspl';
import { PrinterTransport } from './transports/PrinterTransport';
import { WebBluetoothTransport } from './transports/WebBluetoothTransport';
import { RawBtBridgeTransport } from './transports/RawBtBridgeTransport';
import { BrowserPrintTransport } from './transports/BrowserPrintTransport';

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

// Singleton transport instances
const bleTransport = new WebBluetoothTransport();
const rawbtTransport = new RawBtBridgeTransport();
const browserTransport = new BrowserPrintTransport();

export function resolveLabelTransport(connectionType?: string): PrinterTransport {
  if (connectionType === 'rawbt') return rawbtTransport;
  if (connectionType === 'browser') return browserTransport;
  return bleTransport;
}

export function getActiveLabelBluetoothPrinter(): LabelBluetoothInfo | null {
  if (typeof window === 'undefined') return null;
  const status = bleTransport.getStatus();
  if (!status.name && !status.id) return null;
  return {
    id: status.id || '',
    name: status.name,
    connected: status.connected,
  };
}

/**
 * Scan and connect to Bluetooth BLE thermal label printer
 */
export async function connectLabelBluetoothPrinter(): Promise<LabelBluetoothInfo> {
  const status = await bleTransport.connect();
  return {
    id: status.id || '',
    name: status.name,
    connected: status.connected,
  };
}

/**
 * Disconnect active Bluetooth label printer
 */
export async function disconnectLabelBluetoothPrinter(): Promise<void> {
  await bleTransport.disconnect();
}

/**
 * Send raw binary bytes to Bluetooth label printer via WebBluetoothTransport
 */
export async function sendRawLabelBluetooth(
  data: Uint8Array,
  onProgress?: (sentBytes: number, totalBytes: number) => void
): Promise<void> {
  await bleTransport.send(data, onProgress);
}

/**
 * Execute thermal label printing across configured PrinterTransport
 */
export async function executeLabelPrintJob(
  items: LabelPrintItem[],
  labelSettings: BarcodeLabelSettings,
  customPrinterSettings?: LabelPrinterSettings,
  onProgress?: (progressPct: number) => void
): Promise<LabelPrintResult> {
  const printerSettings = customPrinterSettings || getLabelPrinterSettings();
  const method = printerSettings.connectionType || 'bluetooth_ble';
  const transport = resolveLabelTransport(method);

  const buildPayload = () =>
    buildTsplLabelCommands(items, labelSettings, {
      density: printerSettings.density,
      speed: printerSettings.speed,
      gapMm: printerSettings.gapMm,
      sensorType: printerSettings.sensorType,
      printEngine: printerSettings.printEngine || 'hybrid_tspl',
      bitmapPolarity: printerSettings.bitmapPolarity || 'inverted_rpp02n',
    });

  // 1. Direct Web Bluetooth BLE Transport
  if (method === 'bluetooth_ble' && bleTransport.isSupported()) {
    const status = bleTransport.getStatus();
    if (status.connected) {
      try {
        const rawBytes = buildPayload();
        await transport.send(rawBytes, (sent, total) => {
          if (onProgress) {
            onProgress(Math.round((sent / total) * 100));
          }
        });
        return {
          success: true,
          method: 'bluetooth_ble',
          message: `Berhasil mencetak ${items.length} item ke ${status.name}!`,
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

  // 2. RawBT Android Bridge Transport (untuk Bluetooth Classic SPP / USB / LAN)
  if (method === 'rawbt' && rawbtTransport.isSupported()) {
    try {
      const rawBytes = buildPayload();
      await rawbtTransport.send(rawBytes, (sent, total) => {
        if (onProgress) {
          onProgress(Math.round((sent / total) * 100));
        }
      });
      return {
        success: true,
        method: 'rawbt',
        message: 'Data label berhasil dikirim ke aplikasi RawBT Android.',
      };
    } catch (err: any) {
      return {
        success: false,
        method: 'rawbt',
        message: 'Gagal mengirim ke RawBT.',
        error: err.message,
      };
    }
  }

  // 3. Browser Print Transport Fallback
  if (browserTransport.isSupported()) {
    try {
      await browserTransport.send(new Uint8Array(0));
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
    message: 'Tidak ada jalur transport printer label yang tersedia.',
  };
}

/**
 * Execute a test label print (1 sample row)
 */
export async function executeTestLabelPrint(
  labelSettings: BarcodeLabelSettings,
  customPrinterSettings?: LabelPrinterSettings
): Promise<LabelPrintResult> {
  const printerSettings = customPrinterSettings || getLabelPrinterSettings();
  const method = printerSettings.connectionType || 'bluetooth_ble';

  const buildTestPayload = () =>
    buildTsplTestLabel(labelSettings, {
      density: printerSettings.density,
      speed: printerSettings.speed,
      gapMm: printerSettings.gapMm,
      sensorType: printerSettings.sensorType,
      printEngine: printerSettings.printEngine || 'hybrid_tspl',
      bitmapPolarity: printerSettings.bitmapPolarity || 'inverted_rpp02n',
    });

  if (method === 'bluetooth_ble' && bleTransport.isSupported()) {
    const status = bleTransport.getStatus();
    if (status.connected) {
      try {
        const rawBytes = buildTestPayload();
        await bleTransport.send(rawBytes);
        return {
          success: true,
          method: 'bluetooth_ble',
          message: `Tes cetak label berhasil dikirim ke ${status.name}!`,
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
  }

  if (method === 'rawbt' && rawbtTransport.isSupported()) {
    try {
      const rawBytes = buildTestPayload();
      await rawbtTransport.send(rawBytes);
      return {
        success: true,
        method: 'rawbt',
        message: 'Tes cetak label berhasil dikirim ke RawBT Android.',
      };
    } catch (err: any) {
      return {
        success: false,
        method: 'rawbt',
        message: 'Gagal melakukan tes cetak via RawBT.',
        error: err.message,
      };
    }
  }

  if (browserTransport.isSupported()) {
    await browserTransport.send(new Uint8Array(0));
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
