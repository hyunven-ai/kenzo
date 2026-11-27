/**
 * TSPL-2 (TSC Page Language) Command Generator
 * Generates binary command streams for thermal label barcode printers (Xprinter, Panda, Kassen, Blueprint, Gprinter, Rongta, etc.)
 * Resolution: 203 DPI (8 dots = 1 mm)
 */

import { BarcodeLabelSettings } from './barcodeSettings';
import { LabelPrintItem } from '@/components/ui/PrintBarcodeLabel';
import { formatRupiah } from './utils';

export interface TsplPrintOptions {
  density?: number; // 1 - 15 (Default: 8)
  speed?: number;   // 2 - 4 inch/sec (Default: 3)
  gapMm?: number;   // Celah antar stiker (Default: 2mm)
  sensorType?: 'gap' | 'continuous' | 'black_mark';
}

/**
 * Build TSPL binary commands for a single label or a row of 2-column labels
 */
export function buildTsplLabelCommands(
  items: LabelPrintItem[],
  settings: BarcodeLabelSettings,
  options: TsplPrintOptions = {}
): Uint8Array {
  const encoder = new TextEncoder();
  let script = '';

  const widthMm = settings.widthMm || 40;
  const heightMm = settings.heightMm || 30;
  const columns = settings.columns === 2 ? 2 : 1;
  const columnGapMm = settings.columnGapMm || 2;
  const totalWidthMm = columns === 2 ? widthMm * 2 + columnGapMm : widthMm;

  const density = options.density ?? 8;
  const speed = options.speed ?? 3;
  const gapMm = options.gapMm ?? settings.gapMm ?? 2;
  const sensorType = options.sensorType ?? (settings.paperMode === 'continuous_receipt' ? 'continuous' : 'gap');

  // Header printer setup
  script += `SIZE ${totalWidthMm} mm, ${heightMm} mm\r\n`;
  if (sensorType === 'continuous') {
    script += `GAP 0 mm, 0 mm\r\n`;
  } else if (sensorType === 'black_mark') {
    script += `BLINE 2 mm, 0 mm\r\n`;
  } else {
    script += `GAP ${gapMm} mm, 0 mm\r\n`;
  }

  script += `SPEED ${speed}\r\n`;
  script += `DENSITY ${density}\r\n`;
  script += `DIRECTION ${settings.orientation === 'landscape' ? 0 : 1}\r\n`;

  // Offset reference (dots = mm * 8)
  const refX = Math.round((settings.offsetXMm || 0) * 8);
  const refY = Math.round((settings.offsetYMm || 0) * 8);
  script += `REFERENCE ${Math.max(0, refX)},${Math.max(0, refY)}\r\n`;
  script += `CLS\r\n`;

  // Flatten items according to qtyPrint
  const flatLabels: LabelPrintItem[] = [];
  items.forEach(item => {
    const qty = Math.max(1, item.qtyPrint || 1);
    for (let i = 0; i < qty; i++) {
      flatLabels.push(item);
    }
  });

  if (flatLabels.length === 0) {
    return encoder.encode(script);
  }

  // Helper to sanitize text for TSPL (remove quotes and line breaks)
  const sanitize = (val: string) => val.replace(/["\r\n]/g, '').trim();

  // Helper to render one label onto TSPL buffer at given startX dots
  const appendLabelToScript = (item: LabelPrintItem, startX: number) => {
    const labelWidthDots = widthMm * 8;
    const isMini = heightMm <= 18 || widthMm <= 33;

    let curY = isMini ? 8 : 12;

    // 1. Nama Toko
    if (settings.showShopName && settings.shopName) {
      const shop = sanitize(settings.shopName);
      // Font "2" (12x20) or "3" (16x24)
      const font = isMini ? '2' : '3';
      // Center calculation: (labelWidthDots - length * charWidth) / 2
      const charWidth = isMini ? 12 : 16;
      const x = Math.max(startX + 4, startX + Math.round((labelWidthDots - shop.length * charWidth) / 2));
      script += `TEXT ${x},${curY},"${font}",0,1,1,"${shop}"\r\n`;
      curY += isMini ? 18 : 26;
    }

    // 2. Nama Barang & Varian
    if (settings.showItemName && item.nama) {
      const variant = [item.ukuran, item.warna].filter(Boolean).join('/');
      const fullName = sanitize(`${item.nama}${variant ? ' ' + variant : ''}`);
      const maxChars = isMini ? 16 : Math.floor(labelWidthDots / 12);
      const trimmed = fullName.length > maxChars ? fullName.slice(0, maxChars - 1) + '..' : fullName;
      const x = Math.max(startX + 4, startX + Math.round((labelWidthDots - trimmed.length * 12) / 2));
      script += `TEXT ${x},${curY},"2",0,1,1,"${trimmed}"\r\n`;
      curY += isMini ? 18 : 24;
    }

    // 3. Barcode 1D (Code 128 / Code 39)
    const barcodeVal = sanitize(item.barcode);
    const barcodeType = settings.barcodeFormat === 'EAN13' ? 'EAN13' : settings.barcodeFormat === 'CODE39' ? '39' : '128';
    const bcHeight = isMini ? 32 : heightMm <= 30 ? 46 : 64;
    const narrowBar = isMini ? 1 : 2;
    const wideBar = isMini ? 2 : 4;

    // Estimate barcode width in dots
    const estBcWidth = barcodeVal.length * (narrowBar * 11) + 30;
    const bcX = Math.max(startX + 6, startX + Math.round((labelWidthDots - estBcWidth) / 2));

    // humanReadable: 0 = no text, 2 = center below barcode
    const humanReadable = isMini ? 0 : settings.showBarcodeText ? 2 : 0;
    script += `BARCODE ${bcX},${curY},"${barcodeType}",${bcHeight},${humanReadable},0,${narrowBar},${wideBar},"${barcodeVal}"\r\n`;
    curY += bcHeight + (isMini ? 4 : 8);

    // 4. Harga Jual & Kode Teks (jika mini atau showBarcodeText)
    if (isMini) {
      // Baris bawah mini: Barcode text kiri, Harga kanan
      const priceText = (settings.showPrice && item.harga_jual > 0) ? formatRupiah(item.harga_jual) : '';
      if (settings.showBarcodeText) {
        script += `TEXT ${startX + 4},${curY},"1",0,1,1,"${barcodeVal}"\r\n`;
      }
      if (priceText) {
        const pLen = priceText.length * 12;
        const pX = startX + labelWidthDots - pLen - 4;
        script += `TEXT ${Math.max(startX + 80, pX)},${curY},"2",0,1,1,"${priceText}"\r\n`;
      }
    } else {
      // Format reguler
      if (settings.showPrice && item.harga_jual > 0) {
        const priceText = formatRupiah(item.harga_jual);
        const pX = Math.max(startX + 4, startX + Math.round((labelWidthDots - priceText.length * 16) / 2));
        script += `TEXT ${pX},${curY},"3",0,1,1,"${priceText}"\r\n`;
      }
    }
  };

  // Process rows: 1 column vs 2 columns (2 Line)
  if (columns === 2) {
    for (let i = 0; i < flatLabels.length; i += 2) {
      script += `CLS\r\n`;
      const leftItem = flatLabels[i];
      appendLabelToScript(leftItem, 0);

      if (i + 1 < flatLabels.length) {
        const rightItem = flatLabels[i + 1];
        const rightStartX = Math.round((widthMm + columnGapMm) * 8);
        appendLabelToScript(rightItem, rightStartX);
      }
      script += `PRINT 1,1\r\n`;
    }
  } else {
    // 1 column: group identical sequential labels for fast printing
    for (let i = 0; i < flatLabels.length; i++) {
      script += `CLS\r\n`;
      appendLabelToScript(flatLabels[i], 0);
      script += `PRINT 1,1\r\n`;
    }
  }

  return encoder.encode(script);
}

/**
 * Generate a sample test label for calibration (TSPL)
 */
export function buildTsplTestLabel(settings: BarcodeLabelSettings, options: TsplPrintOptions = {}): Uint8Array {
  const sampleItem: LabelPrintItem = {
    id: 9999,
    barcode: 'KZ-TEST-001',
    nama: 'Label Thermal Test OK',
    harga_jual: 35000,
    qtyPrint: 1,
    ukuran: 'STD',
    warna: 'HITAM',
  };
  return buildTsplLabelCommands([sampleItem], settings, options);
}
