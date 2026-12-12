/**
 * TSPL-2 (TSC Page Language) Command Generator
 * Generates binary command streams for thermal label barcode printers (Xprinter, Panda, Kassen, Blueprint, Gprinter, Rongta, etc.)
 * Resolution: 203 DPI (8 dots = 1 mm)
 */

import { BarcodeLabelSettings } from './barcodeSettings';
import { LabelPrintItem } from '@/components/ui/PrintBarcodeLabel';
import { formatRupiah } from './utils';
import { buildTsplBitmapLabelCommands, TsplPrintOptions } from './labelBitmap';
import { buildHybridTsplLabelCommands } from './tsplHybrid';

export type { TsplPrintOptions };

/**
 * Build TSPL binary commands for a single label or a row of 2-column labels
 */
export function buildTsplLabelCommands(
  items: LabelPrintItem[],
  settings: BarcodeLabelSettings,
  options: TsplPrintOptions = {}
): Uint8Array {
  const engine = options.printEngine || 'hybrid_tspl';

  if (typeof document !== 'undefined') {
    if (engine === 'hybrid_tspl') {
      try {
        return buildHybridTsplLabelCommands(items, settings, {
          density: options.density,
          speed: options.speed,
          gapMm: options.gapMm,
          sensorType: options.sensorType,
          bitmapPolarity: options.bitmapPolarity,
        });
      } catch (err) {
        console.warn('Hybrid TSPL generation error, falling back to full graphic:', err);
      }
    }

    if (engine === 'graphic_hd' || engine === 'hybrid_tspl') {
      try {
        return buildTsplBitmapLabelCommands(items, settings, options);
      } catch (err) {
        console.warn('Canvas TSPL Bitmap generation error, falling back to TSPL text commands:', err);
      }
    }
  }

  const encoder = new TextEncoder();
  let script = '';

  const widthMm = settings.widthMm || 40;
  const heightMm = settings.heightMm || 30;
  const columns = settings.columns === 2 ? 2 : 1;
  const columnGapMm = settings.columnGapMm ?? 2;
  const sideMarginMm = settings.sideMarginMm !== undefined && settings.sideMarginMm >= 0
    ? settings.sideMarginMm
    : (columns === 2 ? 3.5 : 0);

  // Total backing paper width (72mm = 576 dots printhead untuk 2 kolom agar koordinat 28..568 tidak terpotong)
  const totalWidthMm = columns === 2
    ? Math.min(72, Math.max(72, Math.round(sideMarginMm * 2 + widthMm * 2 + columnGapMm + 4)))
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

  const isMini = heightMm <= 20 || widthMm <= 35;

  script += `SPEED ${speed}\r\n`;
  script += `DENSITY ${density}\r\n`;
  script += `DIRECTION ${settings.orientation === 'landscape' ? 0 : 1}\r\n`;
  if (columns === 1 && isMini) {
    script += `REFERENCE 20,0\r\n`;
    script += `SHIFT 20\r\n`;
  } else {
    script += `REFERENCE 0,0\r\n`;
  }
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

  // Helper to sanitize text for TSPL:
  // Printer thermal China (Iware RPP02N) membaca byte >= 0x80 sebagai huruf Mandarin (GBK/Big5).
  // Normalisasi Unicode & buang karakter non-ASCII (spasi tak terlihat, smart quotes, simbol) agar hanya ASCII murni yang dikirim.
  const sanitize = (val: string) =>
    val
      .normalize('NFKD')
      .replace(/[\u00A0\u200B-\u200D\uFEFF]/g, ' ')
      .replace(/[–—]/g, '-')
      .replace(/[‘’]/g, "'")
      .replace(/["“”\r\n]/g, '')
      .replace(/[^\x20-\x7E]/g, '')
      .replace(/\s+/g, ' ')
      .trim();

  // User calibration offsets (dots = mm * 8)
  const refX = Math.round((settings.offsetXMm || 0) * 8);
  const refY = Math.round((settings.offsetYMm || 0) * 8);
  const leftMarginDots = Math.round(sideMarginMm * 8);

  const labelWidthDots = widthMm * 8;

  // Helper to render one label onto TSPL buffer at given startX dots
  const appendLabelToScript = (item: LabelPrintItem, startX: number) => {
    if (isMini) {
      // ==============================================================
      // MINI FORMAT (e.g. 33x15mm, 30x20mm) - Non-overlapping layout
      // ==============================================================
      // Safe padding for mini label boundaries
      const padX = 14;
      const usableWidth = labelWidthDots - padX * 2;

      // Real thermal ROM font "1" on mobile printers (Iware, RPP02N, Xprinter) is ~12 dots wide
      const charWidthEst = 12;
      const maxTextChars = Math.max(12, Math.floor(usableWidth / charWidthEst));

      const hasShop = Boolean(settings.showShopName && settings.shopName);
      const hasItem = Boolean(settings.showItemName && item.nama);

      const curY = refY;

      if (hasShop && hasItem) {
        // Mode 4 Baris Berjarak Rapi (ROM Font "1" tinggi ~20 dots, lebar rata-rata ~11.5 dots/char):
        // 1. Nama Toko (Y: 5..25) - Margin atas aman agar tidak terpotong tepi stiker
        const shop = sanitize(settings.shopName);
        const trimmedShop = shop.length > maxTextChars ? shop.slice(0, maxTextChars - 1) + '.' : shop;
        const shopWidth = Math.round(trimmedShop.length * 11.5);
        const shopX = Math.max(2, startX + Math.max(padX, Math.round((labelWidthDots - shopWidth) / 2)));
        script += `TEXT ${shopX},${curY + 5},"1",0,1,1,"${trimmedShop}"\r\n`;

        // 2. Nama Barang & Varian (Y: 26..46) - Centering presisi (11.5 dots/char)
        const variant = [item.ukuran, item.warna].filter(Boolean).join('/');
        const rawName = `${item.nama}${variant ? ' ' + variant : ''}`;
        const fullName = sanitize(rawName);
        const trimmedItem = fullName.length > maxTextChars ? fullName.slice(0, maxTextChars - 2) + '..' : fullName;
        const itemWidth = Math.round(trimmedItem.length * 11.5);
        const itemX = Math.max(2, startX + Math.max(8, Math.round((labelWidthDots - itemWidth) / 2)));
        script += `TEXT ${itemX},${curY + 26},"1",0,1,1,"${trimmedItem}"\r\n`;

        // 3. Barcode 1D (Y: 49..87, Height: 38 dots - Auto narrow=2 jika muat di 33mm)
        const barcodeVal = sanitize(item.barcode);
        const barcodeType = settings.barcodeFormat === 'EAN13' ? 'EAN13' : settings.barcodeFormat === 'CODE39' ? '39' : '128';
        const bcHeight = 38;
        const digitPairs = (barcodeVal.match(/\d{2}/g) || []).length;
        const effectiveSymbols = barcodeVal.length - digitPairs + 4;
        const canUseNarrow2 = effectiveSymbols * 22 <= labelWidthDots - 12;
        const narrowBar = canUseNarrow2 ? 2 : 1;
        const wideBar = narrowBar * 2;
        const estBcWidth = effectiveSymbols * (narrowBar * 11) + 4;
        const bcX = Math.max(2, startX + Math.max(6, Math.round((labelWidthDots - estBcWidth) / 2)) + 12);
        script += `BARCODE ${bcX},${curY + 49},"${barcodeType}",${bcHeight},0,0,${narrowBar},${wideBar},"${barcodeVal}"\r\n`;

        // 4. Baris Bawah: Kode Barcode & Harga Jual (Y: 93..113)
        // Gunakan estimasi lebar aktual Font "1" (~12 dots/char) dan cegah koordinat X negatif
        const bottomY = curY + 92;
        const hasPrice = settings.showPrice && item.harga_jual > 0;
        const priceText = hasPrice ? ('Rp' + item.harga_jual.toLocaleString('id-ID')) : '';
        const estBcWidthDots = Math.round(barcodeVal.length * 11);
        const estPriceWidthDots = Math.round(priceText.length * 12);

        if (settings.showBarcodeText && hasPrice) {
          const bcTextX = Math.max(2, startX + 10);
          const maxRightEdge = Math.min(startX + labelWidthDots - 16, 570);
          const idealPriceX = maxRightEdge - estPriceWidthDots;
          const priceX = Math.max(bcTextX + estBcWidthDots + 6, idealPriceX);
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
          script += `TEXT ${priceX},${bottomY},"1",0,1,1,"${priceText}"\r\n`;
        } else if (settings.showBarcodeText) {
          const bcTextX = startX + Math.max(padX, Math.round((labelWidthDots - estBcWidthDots) / 2));
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
        } else if (hasPrice) {
          const priceX = startX + Math.max(padX, Math.round((labelWidthDots - estPriceWidthDots) / 2));
          script += `TEXT ${priceX},${bottomY},"1",0,1,1,"${priceText}"\r\n`;
        }
      } else if (hasShop || hasItem) {
        // Mode 3 Baris Lebih Leluasa (+Margin Top 8 dots agar aman dari kemiringan kertas):
        const singleText = hasItem
          ? (() => {
              const variant = [item.ukuran, item.warna].filter(Boolean).join('/');
              return sanitize(`${item.nama}${variant ? ' ' + variant : ''}`);
            })()
          : sanitize(settings.shopName);
        const trimmed = singleText.length > maxTextChars ? singleText.slice(0, maxTextChars - 2) + '..' : singleText;
        const textWidth = Math.round(trimmed.length * 11.5);
        const textX = Math.max(2, startX + Math.max(8, Math.round((labelWidthDots - textWidth) / 2)));
        script += `TEXT ${textX},${curY + 8},"1",0,1,1,"${trimmed}"\r\n`;

        // Barcode (Y: 34..86, Height: 52 dots ~6.5mm - Auto narrow=2 jika muat di 33mm)
        const barcodeVal = sanitize(item.barcode);
        const barcodeType = settings.barcodeFormat === 'EAN13' ? 'EAN13' : settings.barcodeFormat === 'CODE39' ? '39' : '128';
        const bcHeight = 52;
        const digitPairs = (barcodeVal.match(/\d{2}/g) || []).length;
        const effectiveSymbols = barcodeVal.length - digitPairs + 4;
        const canUseNarrow2 = effectiveSymbols * 22 <= labelWidthDots - 12;
        const narrowBar = canUseNarrow2 ? 2 : 1;
        const wideBar = narrowBar * 2;
        const estBcWidth = effectiveSymbols * (narrowBar * 11) + 4;
        const bcX = Math.max(2, startX + Math.max(6, Math.round((labelWidthDots - estBcWidth) / 2)) + 12);
        script += `BARCODE ${bcX},${curY + 34},"${barcodeType}",${bcHeight},0,0,${narrowBar},${wideBar},"${barcodeVal}"\r\n`;

        // Baris Bawah (Y: 92..110)
        const bottomY = curY + 92;
        const hasPrice = settings.showPrice && item.harga_jual > 0;
        const priceText = hasPrice ? ('Rp' + item.harga_jual.toLocaleString('id-ID')) : '';
        const estBcWidthDots = barcodeVal.length * 11;
        const estPriceWidthDots = priceText.length * 11;

        if (settings.showBarcodeText && hasPrice) {
          const bcTextX = startX + padX;
          const idealPriceX = startX + labelWidthDots - estPriceWidthDots - padX;
          const priceX = Math.max(bcTextX + estBcWidthDots + 12, idealPriceX);
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
          script += `TEXT ${priceX},${bottomY},"1",0,1,1,"${priceText}"\r\n`;
        } else if (settings.showBarcodeText) {
          const bcTextX = startX + Math.max(padX, Math.round((labelWidthDots - estBcWidthDots) / 2));
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
        } else if (hasPrice) {
          const priceX = startX + Math.max(padX, Math.round((labelWidthDots - estPriceWidthDots) / 2));
          script += `TEXT ${priceX},${bottomY},"1",0,1,1,"${priceText}"\r\n`;
        }
      } else {
        // Mode Barcode Saja + Kode & Harga
        const barcodeVal = sanitize(item.barcode);
        const barcodeType = settings.barcodeFormat === 'EAN13' ? 'EAN13' : settings.barcodeFormat === 'CODE39' ? '39' : '128';
        const bcHeight = 60;
        const estBcWidth = (barcodeVal.length + 3) * 11 + 2;
        const bcX = startX + Math.max(padX, Math.round((labelWidthDots - estBcWidth) / 2));
        script += `BARCODE ${bcX},${curY + 16},"${barcodeType}",${bcHeight},0,0,1,2,"${barcodeVal}"\r\n`;

        const bottomY = curY + 88;
        const hasPrice = settings.showPrice && item.harga_jual > 0;
        const priceText = hasPrice ? ('Rp' + item.harga_jual.toLocaleString('id-ID')) : '';
        const estBcWidthDots = barcodeVal.length * 11;
        const estPriceWidthDots = priceText.length * 11;

        if (settings.showBarcodeText && hasPrice) {
          const bcTextX = startX + padX;
          const idealPriceX = startX + labelWidthDots - estPriceWidthDots - padX;
          const priceX = Math.max(bcTextX + estBcWidthDots + 12, idealPriceX);
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
          script += `TEXT ${priceX},${bottomY},"1",0,1,1,"${priceText}"\r\n`;
        } else if (settings.showBarcodeText) {
          const bcTextX = startX + Math.max(padX, Math.round((labelWidthDots - estBcWidthDots) / 2));
          script += `TEXT ${bcTextX},${bottomY},"1",0,1,1,"${barcodeVal}"\r\n`;
        } else if (hasPrice) {
          const priceX = startX + Math.max(padX, Math.round((labelWidthDots - estPriceWidthDots) / 2));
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
    // Hardware physical baseline for 2-column sticker rolls (e.g. 33x15mm on 72-80mm thermal printhead):
    // Standard roll backing paper has ~4.0mm (32 dots) left liner margin before Sticker 1
    // Sticker 1 spans dots 32..296 (33mm = 264 dots)
    // Physical gap spans dots 296..312 (2.0mm = 16 dots)
    // Sticker 2 spans dots 312..576 (33mm = 264 dots) -> exactly fills 72mm / 576 dots printhead!
    const hwBaseLeftDots = isMini ? 42 : 24;
    const hwBaseColStrideDots = isMini ? 280 : Math.round((widthMm + 2) * 8);

    const userSideMarginDots = Math.round((settings.sideMarginMm || 0) * 8);
    // Jika user set gap < 1mm (misal 0.5 atau 0), tetap gunakan baseline standar 2mm agar stiker 2 tidak menabrak stiker 1
    const userColGapOffsetDots = (settings.columnGapMm !== undefined && settings.columnGapMm >= 1)
      ? Math.round((settings.columnGapMm - 2) * 8)
      : 0;

    const leftStartX = hwBaseLeftDots + userSideMarginDots + refX;
    const rightStartX = leftStartX + hwBaseColStrideDots + userColGapOffsetDots;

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
