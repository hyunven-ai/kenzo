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
  const sideMarginMm = settings.sideMarginMm !== undefined && settings.sideMarginMm >= 0
    ? settings.sideMarginMm
    : (columns === 2 ? 3.5 : 0);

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
      // Inner padding to prevent physical edge clipping
      const innerPadLeft = 18;
      const innerPadRight = 22; // Extra padding on right to protect price text
      const usableWidth = labelWidthDots - innerPadLeft - innerPadRight;

      // Real thermal ROM font "1" on mobile printers (Iware, RPP02N, Xprinter) is ~10-11 dots wide
      const charWidthEst = 11;
      const maxTextChars = Math.max(12, Math.floor(usableWidth / charWidthEst));

      const hasShop = Boolean(settings.showShopName && settings.shopName);
      const hasItem = Boolean(settings.showItemName && item.nama);

      const curY = refY;

      if (hasShop && hasItem) {
        // Mode 4 Baris Berjarak Rapi & Seimbang:
        // 1. Nama Toko (Y: 6..20)
        const shop = sanitize(settings.shopName);
        const trimmedShop = shop.length > maxTextChars ? shop.slice(0, maxTextChars - 1) + '.' : shop;
        const shopWidth = trimmedShop.length * 10;
        const shopX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - shopWidth) / 2));
        script += `TEXT ${shopX},${curY + 6},"1",0,1,1,"${trimmedShop}"\r\n`;

        // 2. Nama Barang & Varian (Y: 24..38)
        const variant = [item.ukuran, item.warna].filter(Boolean).join('/');
        const rawName = `${item.nama}${variant ? ' ' + variant : ''}`;
        const fullName = sanitize(rawName);
        const trimmedItem = fullName.length > maxTextChars ? fullName.slice(0, maxTextChars - 2) + '..' : fullName;
        const itemWidth = trimmedItem.length * 10;
        const itemX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - itemWidth) / 2));
        script += `TEXT ${itemX},${curY + 24},"1",0,1,1,"${trimmedItem}"\r\n`;

        // 3. Barcode 1D (Y: 46..72, Height: 26 dots)
        // Jarak 8 dots dari baris 2 (selesai di 38, barcode mulai di 46) -> 100% BEBAS TABRAKAN
        const barcodeVal = sanitize(item.barcode);
        const barcodeType = settings.barcodeFormat === 'EAN13' ? 'EAN13' : settings.barcodeFormat === 'CODE39' ? '39' : '128';
        const bcHeight = 26;
        const narrowBar = 1;
        const wideBar = 2;
        const estBcWidth = (barcodeVal.length + 3) * 11 + 2;
        const bcX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - estBcWidth) / 2));
        script += `BARCODE ${bcX},${curY + 46},"${barcodeType}",${bcHeight},0,0,${narrowBar},${wideBar},"${barcodeVal}"\r\n`;

        // 4. Baris Bawah: Kode Barcode & Harga Jual (Y: 82..98)
        // Jarak 10 dots dari barcode (selesai di 72, teks mulai di 82) -> 100% BERSIH & RAPI
        const bottomY = curY + 82;
        const hasPrice = settings.showPrice && item.harga_jual > 0;
        const priceText = hasPrice ? formatRupiah(item.harga_jual) : '';
        const priceWidth = priceText.length * 10.5;

        if (settings.showBarcodeText && hasPrice) {
          const bcTextX = startX + innerPadLeft;
          const priceX = startX + labelWidthDots - Math.round(priceWidth) - innerPadRight;
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
          script += `TEXT ${priceX},${bottomY},"1",0,1,1,"${priceText}"\r\n`;
        } else if (settings.showBarcodeText) {
          const bcWidth = barcodeVal.length * 10;
          const bcTextX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - bcWidth) / 2));
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
        } else if (hasPrice) {
          const priceX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - priceWidth) / 2));
          script += `TEXT ${priceX},${bottomY},"1",0,1,1,"${priceText}"\r\n`;
        }
      } else if (hasShop || hasItem) {
        // Mode 3 Baris Lebih Leluasa:
        const singleText = hasItem
          ? (() => {
              const variant = [item.ukuran, item.warna].filter(Boolean).join('/');
              return sanitize(`${item.nama}${variant ? ' ' + variant : ''}`);
            })()
          : sanitize(settings.shopName);
        const trimmed = singleText.length > maxTextChars ? singleText.slice(0, maxTextChars - 2) + '..' : singleText;
        const textWidth = trimmed.length * 10;
        const textX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - textWidth) / 2));
        script += `TEXT ${textX},${curY + 8},"1",0,1,1,"${trimmed}"\r\n`;

        // Barcode (Y: 34..66, Height: 32 dots)
        const barcodeVal = sanitize(item.barcode);
        const barcodeType = settings.barcodeFormat === 'EAN13' ? 'EAN13' : settings.barcodeFormat === 'CODE39' ? '39' : '128';
        const bcHeight = 32;
        const estBcWidth = (barcodeVal.length + 3) * 11 + 2;
        const bcX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - estBcWidth) / 2));
        script += `BARCODE ${bcX},${curY + 34},"${barcodeType}",${bcHeight},0,0,1,2,"${barcodeVal}"\r\n`;

        // Baris Bawah (Y: 78..94)
        const bottomY = curY + 78;
        const hasPrice = settings.showPrice && item.harga_jual > 0;
        const priceText = hasPrice ? formatRupiah(item.harga_jual) : '';
        const priceWidth = priceText.length * 10.5;

        if (settings.showBarcodeText && hasPrice) {
          const bcTextX = startX + innerPadLeft;
          const priceX = startX + labelWidthDots - Math.round(priceWidth) - innerPadRight;
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
          script += `TEXT ${priceX},${bottomY},"1",0,1,1,"${priceText}"\r\n`;
        } else if (settings.showBarcodeText) {
          const bcWidth = barcodeVal.length * 10;
          const bcTextX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - bcWidth) / 2));
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
        } else if (hasPrice) {
          const priceX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - priceWidth) / 2));
          script += `TEXT ${priceX},${bottomY},"1",0,1,1,"${priceText}"\r\n`;
        }
      } else {
        // Mode Barcode Saja + Kode & Harga
        const barcodeVal = sanitize(item.barcode);
        const barcodeType = settings.barcodeFormat === 'EAN13' ? 'EAN13' : settings.barcodeFormat === 'CODE39' ? '39' : '128';
        const bcHeight = 44;
        const estBcWidth = (barcodeVal.length + 3) * 11 + 2;
        const bcX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - estBcWidth) / 2));
        script += `BARCODE ${bcX},${curY + 18},"${barcodeType}",${bcHeight},0,0,1,2,"${barcodeVal}"\r\n`;

        const bottomY = curY + 76;
        const hasPrice = settings.showPrice && item.harga_jual > 0;
        const priceText = hasPrice ? formatRupiah(item.harga_jual) : '';
        const priceWidth = priceText.length * 10.5;

        if (settings.showBarcodeText && hasPrice) {
          const bcTextX = startX + innerPadLeft;
          const priceX = startX + labelWidthDots - Math.round(priceWidth) - innerPadRight;
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
          script += `TEXT ${priceX},${bottomY},"1",0,1,1,"${priceText}"\r\n`;
        } else if (settings.showBarcodeText) {
          const bcWidth = barcodeVal.length * 10;
          const bcTextX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - bcWidth) / 2));
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
        } else if (hasPrice) {
          const priceX = startX + Math.max(innerPadLeft, Math.round((labelWidthDots - priceWidth) / 2));
          script += `TEXT ${priceX},${bottomY},"1",0,1,1,"${priceText}"\r\n`;
        }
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
    });
  }

  return buildTsplLabelCommands(items, settings, options);
}
