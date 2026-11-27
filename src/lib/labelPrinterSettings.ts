/**
 * Label Printer Settings & Storage
 * Dedicated preferences for thermal barcode label printers (separate from receipt printers)
 */

export type LabelPrinterConnectionType = 'bluetooth_ble' | 'rawbt' | 'browser';
export type LabelPrinterProtocol = 'tspl' | 'escpos_raster';
export type LabelPrintEngine = 'graphic_hd' | 'tspl_text';
export type LabelSensorType = 'gap' | 'continuous' | 'black_mark';

export interface LabelPrinterSettings {
  printerName: string;
  printerId: string;
  connectionType: LabelPrinterConnectionType;
  protocol: LabelPrinterProtocol;
  printEngine: LabelPrintEngine; // Default: 'graphic_hd' (Rekomendasi - Presisi & Rapi Sama Seperti Cetak PC)
  density: number;        // 1 - 15 (Default: 8)
  speed: number;          // 2 - 4 inch/sec (Default: 3)
  gapMm: number;          // Celah stiker (Default: 2)
  sensorType: LabelSensorType;
  autoDirectPrint: boolean;
}

export const DEFAULT_LABEL_PRINTER_SETTINGS: LabelPrinterSettings = {
  printerName: 'Printer Label Bluetooth',
  printerId: '',
  connectionType: 'bluetooth_ble',
  protocol: 'tspl',
  printEngine: 'graphic_hd',
  density: 8,
  speed: 3,
  gapMm: 2,
  sensorType: 'gap',
  autoDirectPrint: true,
};

const STORAGE_KEY = 'series_label_printer_settings';

export function getLabelPrinterSettings(): LabelPrinterSettings {
  if (typeof window === 'undefined') return DEFAULT_LABEL_PRINTER_SETTINGS;
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return DEFAULT_LABEL_PRINTER_SETTINGS;
  try {
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_LABEL_PRINTER_SETTINGS,
      ...parsed,
      // Ensure printEngine defaults to graphic_hd if missing from old saved state
      printEngine: parsed.printEngine || 'graphic_hd',
    };
  } catch {
    return DEFAULT_LABEL_PRINTER_SETTINGS;
  }
}

export function saveLabelPrinterSettings(settings: Partial<LabelPrinterSettings>): LabelPrinterSettings {
  if (typeof window === 'undefined') return DEFAULT_LABEL_PRINTER_SETTINGS;
  const current = getLabelPrinterSettings();
  const updated: LabelPrinterSettings = { ...current, ...settings };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    window.dispatchEvent(new Event('label-printer-settings-updated'));
  } catch (err) {
    console.error('Failed to save label printer settings:', err);
  }
  return updated;
}
