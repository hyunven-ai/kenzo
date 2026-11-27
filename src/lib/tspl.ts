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
  const columnGapMm = settings.columnGapMm ?? 2;
  const sideMarginMm = settings.sideMarginMm ?? (columns === 2 ? 2.0 : 0);

  // Total backing paper width
  const totalWidthMm = columns === 2
    ? Math.round(sideMarginMm * 2 + widthMm * 2 + columnGapMm)
    : Math.round(sideMarginMm * 2 + widthMm);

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
  script += `REFERENCE 0,0\r\n`;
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

  // User calibration offsets (dots = mm * 8)
  const refX = Math.round((settings.offsetXMm || 0) * 8);
  const refY = Math.round((settings.offsetYMm || 0) * 8);
  const leftMarginDots = Math.round(sideMarginMm * 8);

  const labelWidthDots = widthMm * 8;
  const isMini = heightMm <= 20 || widthMm <= 35;

  // Helper to render one label onto TSPL buffer at given startX dots
  const appendLabelToScript = (item: LabelPrintItem, startX: number) => {
    if (isMini) {
      // ==============================================================
      // MINI FORMAT (e.g. 33x15mm, 30x20mm) - Non-overlapping layout
      // ==============================================================
      let curY = 3 + refY;

      // 1. Nama Toko (Font 1: 8x12 dots)
      if (settings.showShopName && settings.shopName) {
        const shop = sanitize(settings.shopName);
        const maxChars = Math.floor((labelWidthDots - 20) / 8);
        const trimmedShop = shop.length > maxChars ? shop.slice(0, maxChars - 1) + '.' : shop;
        const textWidth = trimmedShop.length * 8;
        const x = startX + Math.max(10, Math.round((labelWidthDots - textWidth) / 2));
        script += `TEXT ${x},${curY},"1",0,1,1,"${trimmedShop}"\r\n`;
        curY += 13; // 12 dots height + 1 dot gap
      }

      // 2. Nama Barang & Varian (Font 1: 8x12 dots)
      if (settings.showItemName && item.nama) {
        const variant = [item.ukuran, item.warna].filter(Boolean).join('/');
        const fullName = sanitize(`${item.nama}${variant ? ' ' + variant : ''}`);
        const maxChars = Math.floor((labelWidthDots - 20) / 8);
        const trimmed = fullName.length > maxChars ? fullName.slice(0, maxChars - 2) + '..' : fullName;
        const textWidth = trimmed.length * 8;
        const x = startX + Math.max(10, Math.round((labelWidthDots - textWidth) / 2));
        script += `TEXT ${x},${curY},"1",0,1,1,"${trimmed}"\r\n`;
        curY += 14; // 12 dots height + 2 dots gap
      }

      // 3. Barcode 1D (Code 128 / Code 39)
      const barcodeVal = sanitize(item.barcode);
      const barcodeType = settings.barcodeFormat === 'EAN13' ? 'EAN13' : settings.barcodeFormat === 'CODE39' ? '39' : '128';
      
      // Hitung tinggi barcode adaptif agar tidak menabrak baris bawah
      const bcY = curY + 2;
      const bcHeight = 32; // 4mm height (pas dan mudah di-scan)
      const narrowBar = 1;
      const wideBar = 2;

      // Estimasi lebar Code 128: (n + 3) * 11 + 2 dots
      const estBcWidth = (barcodeVal.length + 3) * 11 + 2;
      const bcX = startX + Math.max(10, Math.round((labelWidthDots - estBcWidth) / 2));

      // humanReadable = 0 (teks kode dicetak rapi sendiri di bawah agar tidak tumpang tindih)
      script += `BARCODE ${bcX},${bcY},"${barcodeType}",${bcHeight},0,0,${narrowBar},${wideBar},"${barcodeVal}"\r\n`;
      curY = bcY + bcHeight + 4;

      // 4. Baris Bawah: Kode Barcode (kiri) & Harga Jual (kanan)
      const bottomY = curY;
      if (settings.showBarcodeText) {
        const bcTextX = startX + 10;
        script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
      }

      if (settings.showPrice && item.harga_jual > 0) {
        const priceText = formatRupiah(item.harga_jual);
        // Font 2 (12x20 dots) untuk harga agar mencolok dan terbaca jelas
        const priceWidth = priceText.length * 12;
        const priceX = startX + labelWidthDots - priceWidth - 10;
        script += `TEXT ${priceX},${bottomY},"2",0,1,1,"${priceText}"\r\n`;
      }
    } else {
      // ==============================================================
      // STANDARD FORMAT (e.g. 40x30mm, 50x30mm, 58x40mm)
      // ==============================================================
      let curY = 8 + refY;

      // 1. Nama Toko (Font 3: 16x24 dots)
      if (settings.showShopName && settings.shopName) {
        const shop = sanitize(settings.shopName);
        const textWidth = shop.length * 16;
        const x = startX + Math.max(12, Math.round((labelWidthDots - textWidth) / 2));
        script += `TEXT ${x},${curY},"3",0,1,1,"${shop}"\r\n`;
        curY += 28;
      }

      // 2. Nama Barang & Varian (Font 2: 12x20 dots)
      if (settings.showItemName && item.nama) {
        const variant = [item.ukuran, item.warna].filter(Boolean).join('/');
        const fullName = sanitize(`${item.nama}${variant ? ' ' + variant : ''}`);
        const maxChars = Math.floor((labelWidthDots - 24) / 12);
        const trimmed = fullName.length > maxChars ? fullName.slice(0, maxChars - 2) + '..' : fullName;
        const textWidth = trimmed.length * 12;
        const x = startX + Math.max(12, Math.round((labelWidthDots - textWidth) / 2));
        script += `TEXT ${x},${curY},"2",0,1,1,"${trimmed}"\r\n`;
        curY += 26;
      }

      // 3. Barcode 1D
      const barcodeVal = sanitize(item.barcode);
      const barcodeType = settings.barcodeFormat === 'EAN13' ? 'EAN13' : settings.barcodeFormat === 'CODE39' ? '39' : '128';
      const bcY = curY + 4;
      const bcHeight = heightMm <= 30 ? 52 : 64;
      const narrowBar = 2;
      const wideBar = 4;

      const estBcWidth = (barcodeVal.length + 3) * (narrowBar * 11) + 4;
      const bcX = startX + Math.max(12, Math.round((labelWidthDots - estBcWidth) / 2));

      // humanReadable = 0
      script += `BARCODE ${bcX},${bcY},"${barcodeType}",${bcHeight},0,0,${narrowBar},${wideBar},"${barcodeVal}"\r\n`;
      curY = bcY + bcHeight + 8;

      // 4. Barcode Text (Font 2: 12x20 dots)
      if (settings.showBarcodeText) {
        const textWidth = barcodeVal.length * 12;
        const x = startX + Math.max(12, Math.round((labelWidthDots - textWidth) / 2));
        script += `TEXT ${x},${curY},"2",0,1,1,"${barcodeVal}"\r\n`;
        curY += 24;
      }

      // 5. Harga Jual (Font 3: 16x24 dots atau Font 4)
      if (settings.showPrice && item.harga_jual > 0) {
        const priceText = formatRupiah(item.harga_jual);
        const textWidth = priceText.length * 16;
        const x = startX + Math.max(12, Math.round((labelWidthDots - textWidth) / 2));
        script += `TEXT ${x},${curY},"3",0,1,1,"${priceText}"\r\n`;
      }
    }
  };

  // Process rows: 1 column vs 2 columns (2 Line)
  if (columns === 2) {
    const leftStartX = leftMarginDots + refX;
    const rightStartX = leftStartX + Math.round((widthMm + columnGapMm) * 8);

    for (let i = 0; i < flatLabels.length; i += 2) {
      script += `CLS\r\n`;
      const leftItem = flatLabels[i];
      appendLabelToScript(leftItem, leftStartX);

      if (i + 1 < flatLabels.length) {
        const rightItem = flatLabels[i + 1];
        appendLabelToScript(rightItem, rightStartX);
      }
      script += `PRINT 1,1\r\n`;
    }
  } else {
    const singleStartX = leftMarginDots + refX;
    for (let i = 0; i < flatLabels.length; i++) {
      script += `CLS\r\n`;
      appendLabelToScript(flatLabels[i], singleStartX);
      script += `PRINT 1,1\r\n`;
    }
  }

  return encoder.encode(script);
}

/**
 * Generate sample test labels for calibration (TSPL)
 * If 2-Line (2 columns), prints a test pair so user can verify both columns
 */
export function buildTsplTestLabel(settings: BarcodeLabelSettings, options: TsplPrintOptions = {}): Uint8Array {
  const columns = settings.columns === 2 ? 2 : 1;
  const items: LabelPrintItem[] = [];

  for (let i = 0; i < columns; i++) {
    items.push({
      id: 9991 + i,
      barcode: i === 0 ? 'KZ-TEST-001' : 'KZ-TEST-002',
      nama: i === 0 ? 'Label Test Kolom 1' : 'Label Test Kolom 2',
      harga_jual: i === 0 ? 35000 : 68000,
      qtyPrint: 1,
      ukuran: 'STD',
      warna: 'HITAM',
    });
  }

  return buildTsplLabelCommands(items, settings, options);
}
