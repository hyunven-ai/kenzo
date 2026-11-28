/**
 * TsplHybridRenderer
 * Arsitektur Final Cetak Label Barcode:
 * - Desain seluruh teks menggunakan HTML5 Canvas 203 DPI (bukan font ROM printer)
 * - Teks dikirim sebagai 2 strip BITMAP data biner asli (bukan hex string)
 *   -> Hemat bandwidth BLE >55% dan tidak menimpa area tengah barcode
 * - Barcode tetap menggunakan perintah native TSPL CODE128 (tajam 100% per-dot)
 */

import { BarcodeLabelSettings } from './barcodeSettings';
import { LabelBitmapPolarity } from './labelPrinterSettings';
import { LabelPrintItem } from '@/components/ui/PrintBarcodeLabel';
import { formatRupiah } from './utils';

export interface TsplHybridOptions {
  density?: number;
  speed?: number;
  gapMm?: number;
  sensorType?: 'gap' | 'continuous' | 'black_mark';
  bitmapPolarity?: LabelBitmapPolarity;
}

function fitText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  ellipsis = '..'
): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let current = text;
  while (current.length > 2 && ctx.measureText(current + ellipsis).width > maxWidth) {
    current = current.slice(0, -1);
  }
  return current + ellipsis;
}

function sanitizeTsplBarcode(val: string): string {
  return val.replace(/["\r\n]/g, '').trim();
}

/**
 * Konversi HTMLCanvasElement menjadi raw binary BITMAP TSPL
 * Mengirimkan data biner asli (bukan string hex).
 */
function canvasToBinaryTsplBitmap(
  canvas: HTMLCanvasElement,
  xDots: number,
  yDots: number,
  polarity: LabelBitmapPolarity
): Uint8Array {
  const ctx = canvas.getContext('2d')!;
  const width = canvas.width;
  const height = canvas.height;
  const pixels = ctx.getImageData(0, 0, width, height).data;

  const widthBytes = Math.ceil(width / 8);
  const data = new Uint8Array(widthBytes * height);

  const isInverted = polarity === 'inverted_rpp02n';
  // RPP02N: 1 = putih, 0 = hitam -> isi 0xFF lalu nol-kan bit hitam
  // Standard TSC: 0 = putih, 1 = hitam -> isi 0x00 lalu set-kan bit hitam
  data.fill(isInverted ? 0xff : 0x00);

  const threshold = 185;

  for (let y = 0; y < height; y++) {
    const rowOffset = y * widthBytes;
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = pixels[idx];
      const g = pixels[idx + 1];
      const b = pixels[idx + 2];
      const a = pixels[idx + 3];

      const gray = a < 128 ? 255 : Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      if (gray < threshold) {
        const byteIndex = rowOffset + Math.floor(x / 8);
        const bitOffset = 7 - (x % 8);
        if (isInverted) {
          data[byteIndex] &= ~(1 << bitOffset);
        } else {
          data[byteIndex] |= (1 << bitOffset);
        }
      }
    }
  }

  const headerBytes = new TextEncoder().encode(`BITMAP ${xDots},${yDots},${widthBytes},${height},0,`);
  const trailerBytes = new TextEncoder().encode('\r\n');

  const out = new Uint8Array(headerBytes.length + data.length + trailerBytes.length);
  out.set(headerBytes, 0);
  out.set(data, headerBytes.length);
  out.set(trailerBytes, headerBytes.length + data.length);
  return out;
}

/**
 * Render strip atas (Nama Toko + Nama Barang) untuk satu baris (1 atau 2 kolom)
 */
function renderTopTextStrip(
  rowItems: (LabelPrintItem | null)[],
  settings: BarcodeLabelSettings,
  rowWidthDots: number,
  colPositionsX: number[],
  labelWidthDots: number,
  isMini: boolean
): HTMLCanvasElement {
  const shopPx = isMini ? (settings.hybridShopFontPx || 12) : Math.round((settings.hybridShopFontPx || 12) * 1.5);
  const itemPx = isMini ? (settings.hybridItemFontPx || 11.5) : Math.round((settings.hybridItemFontPx || 11.5) * 1.4);
  const hasShop = Boolean(settings.showShopName && settings.shopName);
  const hasItem = Boolean(settings.showItemName);

  const stripHeight = isMini
    ? Math.max(18, (hasShop ? Math.ceil(shopPx + 2) : 0) + (hasItem ? Math.ceil(itemPx + 2) : 0) + 4)
    : Math.max(26, (hasShop ? Math.ceil(shopPx + 6) : 0) + (hasItem ? Math.ceil(itemPx + 6) : 0) + 6);

  const canvas = document.createElement('canvas');
  canvas.width = rowWidthDots;
  canvas.height = stripHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, rowWidthDots, stripHeight);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';
  ctx.textAlign = 'center';

  const padX = isMini ? 14 : 16;
  const usableWidth = labelWidthDots - padX * 2;

  rowItems.forEach((item, idx) => {
    if (!item) return;
    const startX = colPositionsX[idx];
    const centerX = startX + labelWidthDots / 2;

    if (isMini) {
      let curY = 2;
      if (hasShop) {
        ctx.font = `bold ${shopPx}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif`;
        const shopText = fitText(ctx, settings.shopName.toUpperCase(), usableWidth);
        ctx.fillText(shopText, centerX, curY);
        curY += Math.ceil(shopPx + 2);
      }

      if (hasItem && item.nama) {
        const variant = [item.ukuran, item.warna].filter(Boolean).join('/');
        const rawName = `${item.nama}${variant ? ' (' + variant + ')' : ''}`;
        ctx.font = `600 ${itemPx}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif`;
        const itemText = fitText(ctx, rawName, usableWidth);
        ctx.fillText(itemText, centerX, curY);
      }
    } else {
      let curY = 4;
      if (hasShop) {
        ctx.font = `bold ${shopPx}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif`;
        ctx.fillText(fitText(ctx, settings.shopName.toUpperCase(), usableWidth), centerX, curY);
        curY += Math.ceil(shopPx + 6);
      }
      if (hasItem && item.nama) {
        const variant = [item.ukuran, item.warna].filter(Boolean).join('/');
        const rawName = `${item.nama}${variant ? ' (' + variant + ')' : ''}`;
        ctx.font = `600 ${itemPx}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif`;
        ctx.fillText(fitText(ctx, rawName, usableWidth), centerX, curY);
      }
    }
  });

  return canvas;
}

/**
 * Render strip bawah (Kode Barang + Harga Jual) untuk satu baris (1 atau 2 kolom)
 */
function renderBottomTextStrip(
  rowItems: (LabelPrintItem | null)[],
  settings: BarcodeLabelSettings,
  rowWidthDots: number,
  colPositionsX: number[],
  labelWidthDots: number,
  isMini: boolean
): HTMLCanvasElement {
  const codePx = isMini ? (settings.hybridCodeFontPx || 12) : Math.round((settings.hybridCodeFontPx || 12) * 1.45);
  const pricePx = isMini ? (settings.hybridPriceFontPx || 12.5) : Math.round((settings.hybridPriceFontPx || 12.5) * 1.5);
  const stripHeight = Math.max(isMini ? 20 : 30, Math.ceil(Math.max(codePx, pricePx) + 8));

  const canvas = document.createElement('canvas');
  canvas.width = rowWidthDots;
  canvas.height = stripHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, rowWidthDots, stripHeight);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';

  const padX = isMini ? 14 : 16;

  rowItems.forEach((item, idx) => {
    if (!item) return;
    const startX = colPositionsX[idx];
    const hasPrice = Boolean(settings.showPrice && item.harga_jual > 0);
    const hasCode = Boolean(settings.showBarcodeText && item.barcode);
    const priceText = hasPrice
      ? (isMini ? ('Rp ' + item.harga_jual.toLocaleString('id-ID')) : formatRupiah(item.harga_jual))
      : '';

    const yPad = isMini ? 2 : 4;
    if (hasCode && hasPrice) {
      ctx.font = `bold ${codePx}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
      ctx.textAlign = 'left';
      ctx.fillText(item.barcode, startX + padX, yPad);

      ctx.font = `bold ${pricePx}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif`;
      ctx.textAlign = 'right';
      ctx.fillText(priceText, startX + labelWidthDots - padX, yPad);
    } else if (hasCode) {
      ctx.font = `bold ${codePx}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace`;
      ctx.textAlign = 'center';
      ctx.fillText(item.barcode, startX + labelWidthDots / 2, yPad);
    } else if (hasPrice) {
      ctx.font = `bold ${pricePx}px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif`;
      ctx.textAlign = 'center';
      ctx.fillText(priceText, startX + labelWidthDots / 2, yPad);
    }
  });

  return canvas;
}

/**
 * Bangun stream perintah Hybrid TSPL:
 * - Teks atas & bawah: Canvas 203 DPI -> BITMAP biner
 * - Barcode tengah: Perintah native TSPL BARCODE CODE128
 */
export function buildHybridTsplLabelCommands(
  items: LabelPrintItem[],
  settings: BarcodeLabelSettings,
  options: TsplHybridOptions = {}
): Uint8Array {
  const encoder = new TextEncoder();
  const widthMm = settings.widthMm || 40;
  const heightMm = settings.heightMm || 30;
  const columns = settings.columns === 2 ? 2 : 1;
  const columnGapMm = settings.columnGapMm ?? 2;
  const sideMarginMm = settings.sideMarginMm !== undefined && settings.sideMarginMm >= 0
    ? settings.sideMarginMm
    : (columns === 2 ? 0 : 0);

  const totalWidthMm = columns === 2
    ? Math.min(72, Math.max(72, Math.round(sideMarginMm * 2 + widthMm * 2 + columnGapMm + 4)))
    : Math.round(sideMarginMm * 2 + widthMm);

  const density = options.density ?? 8;
  const speed = options.speed ?? 3;
  const gapMm = options.gapMm ?? settings.gapMm ?? 2;
  const sensorType = options.sensorType ?? (settings.paperMode === 'continuous_receipt' ? 'continuous' : 'gap');
  const polarity: LabelBitmapPolarity = options.bitmapPolarity || 'inverted_rpp02n';

  const labelWidthDots = Math.round(widthMm * 8);
  const labelHeightDots = Math.round(heightMm * 8);
  const isMini = heightMm <= 20 || widthMm <= 35;

  let scriptHeader = `SIZE ${totalWidthMm} mm, ${heightMm} mm\r\n`;
  if (sensorType === 'continuous') {
    scriptHeader += `GAP 0 mm, 0 mm\r\n`;
  } else if (sensorType === 'black_mark') {
    scriptHeader += `BLINE 2 mm, 0 mm\r\n`;
  } else {
    scriptHeader += `GAP ${gapMm} mm, 0 mm\r\n`;
  }
  scriptHeader += `SPEED ${speed}\r\n`;
  scriptHeader += `DENSITY ${density}\r\n`;
  scriptHeader += `DIRECTION ${settings.orientation === 'landscape' ? 0 : 1}\r\n`;

  if (columns === 1 && isMini) {
    scriptHeader += `REFERENCE 20,0\r\n`;
    scriptHeader += `SHIFT 20\r\n`;
  } else {
    scriptHeader += `REFERENCE 0,0\r\n`;
  }

  const headerBytes = encoder.encode(scriptHeader);

  // Flatten items sesuai qtyPrint
  const flatLabels: LabelPrintItem[] = [];
  items.forEach(item => {
    const qty = Math.max(1, item.qtyPrint || 1);
    for (let i = 0; i < qty; i++) {
      flatLabels.push(item);
    }
  });

  if (flatLabels.length === 0) {
    return headerBytes;
  }

  const refX = Math.round((settings.offsetXMm || 0) * 8);
  const refY = Math.round((settings.offsetYMm || 0) * 8);
  const userSideMarginDots = Math.round((settings.sideMarginMm || 0) * 8);

  let colPositionsX: number[] = [];
  let rowWidthDots = 0;

  if (columns === 2) {
    // Pada Iware RPP02N, REFERENCE 0,0 berada ~2.5mm (20 dot) di kiri tepi stiker 1.
    // Kolom 1 mulai di 28 dot, Kolom 2 mulai di 28 + 276 = 304 dot (berakhir di 568 < 576 printhead).
    const hwBaseLeftDots = isMini ? 28 : 24;
    const hwBaseColStrideDots = isMini ? 276 : Math.round((widthMm + 2) * 8);
    const userColGapOffsetDots = (settings.columnGapMm !== undefined && settings.columnGapMm >= 1)
      ? Math.round((settings.columnGapMm - 2) * 8)
      : 0;

    const leftStartX = Math.max(0, hwBaseLeftDots + userSideMarginDots + refX);
    const rightStartX = leftStartX + hwBaseColStrideDots + userColGapOffsetDots;
    colPositionsX = [leftStartX, rightStartX];
    rowWidthDots = Math.ceil(Math.max(576, rightStartX + labelWidthDots) / 8) * 8;
  } else {
    const singleStartX = Math.max(0, userSideMarginDots + refX);
    colPositionsX = [singleStartX];
    rowWidthDots = Math.ceil(Math.max(labelWidthDots, singleStartX + labelWidthDots) / 8) * 8;
  }

  const rows: (LabelPrintItem | null)[][] = [];
  if (columns === 2) {
    for (let i = 0; i < flatLabels.length; i += 2) {
      rows.push([
        flatLabels[i],
        i + 1 < flatLabels.length ? flatLabels[i + 1] : null,
      ]);
    }
  } else {
    for (let i = 0; i < flatLabels.length; i++) {
      rows.push([flatLabels[i]]);
    }
  }

  const clsBytes = encoder.encode('CLS\r\n');
  const printBytes = encoder.encode('PRINT 1,1\r\n');

  const topStripY = Math.max(0, (isMini ? 8 : 10) + refY);
  const sampleTopCanvas = renderTopTextStrip(rows[0] || [], settings, rowWidthDots, colPositionsX, labelWidthDots, isMini);
  const sampleBottomCanvas = renderBottomTextStrip(rows[0] || [], settings, rowWidthDots, colPositionsX, labelWidthDots, isMini);

  const requestedBcHeight = isMini
    ? (settings.hybridBarcodeHeightDots || 48)
    : (labelHeightDots <= 200 ? 58 : Math.round((settings.hybridBarcodeHeightDots || 48) * 1.6));

  const barcodeY = Math.max(0, topStripY + sampleTopCanvas.height + 2);
  const maxSafeBcHeight = Math.max(24, labelHeightDots - barcodeY - sampleBottomCanvas.height - 6);
  const barcodeHeight = Math.min(requestedBcHeight, maxSafeBcHeight);
  const bottomStripY = Math.max(0, barcodeY + barcodeHeight + 3);

  const chunks: Uint8Array[] = [headerBytes];

  for (const row of rows) {
    chunks.push(clsBytes);

    // 1. Strip Atas: Nama Toko + Nama Barang (Canvas -> Binary BITMAP)
    const topCanvas = renderTopTextStrip(row, settings, rowWidthDots, colPositionsX, labelWidthDots, isMini);
    chunks.push(canvasToBinaryTsplBitmap(topCanvas, 0, topStripY, polarity));

    // 2. Tengah: Barcode Native TSPL CODE128 (atau format terpilih)
    let barcodeCmds = '';
    row.forEach((item, colIdx) => {
      if (!item || !item.barcode) return;
      const startX = colPositionsX[colIdx];
      const barcodeVal = sanitizeTsplBarcode(item.barcode);
      if (!barcodeVal) return;

      const barcodeType = settings.barcodeFormat === 'EAN13'
        ? 'EAN13'
        : settings.barcodeFormat === 'CODE39'
          ? '39'
          : '128';
      const canUseNarrow2 = (barcodeVal.length + 3) * 22 <= labelWidthDots - 20;
      const narrowBar = isMini ? (canUseNarrow2 ? 2 : 1) : (widthMm >= 50 ? 2 : 1);
      const wideBar = narrowBar * 2;

      // Estimasi akurat lebar CODE128 (memperhitungkan kompresi Subset C untuk pasangan digit angka)
      const digitPairs = (barcodeVal.match(/\d{2}/g) || []).length;
      const effectiveSymbols = barcodeVal.length - digitPairs + 3;
      const estBcWidth = effectiveSymbols * (narrowBar * 11) + 4;
      const maxBcSpace = labelWidthDots - 16;
      const clampedOffset = Math.max(8, Math.round((labelWidthDots - Math.min(estBcWidth, maxBcSpace)) / 2));
      const bcX = Math.max(2, startX + clampedOffset);

      barcodeCmds += `BARCODE ${bcX},${barcodeY},"${barcodeType}",${barcodeHeight},0,0,${narrowBar},${wideBar},"${barcodeVal}"\r\n`;
    });
    if (barcodeCmds) {
      chunks.push(encoder.encode(barcodeCmds));
    }

    // 3. Strip Bawah: Kode Barang + Harga (Canvas -> Binary BITMAP)
    const bottomCanvas = renderBottomTextStrip(row, settings, rowWidthDots, colPositionsX, labelWidthDots, isMini);
    chunks.push(canvasToBinaryTsplBitmap(bottomCanvas, 0, bottomStripY, polarity));

    chunks.push(printBytes);
  }

  const totalLength = chunks.reduce((acc, c) => acc + c.length, 0);
  const finalBuffer = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    finalBuffer.set(chunk, offset);
    offset += chunk.length;
  }

  return finalBuffer;
}
