/**
 * High-Definition Label Raster Monochrome Bitmap Generator
 * Supports:
 * 1. TSPL-2 BITMAP Commands (100% pixel parity with PC vector/TrueType print)
 * 2. ESC/POS GS v 0 Monochrome Raster (for mini portable continuous printers)
 * Resolution: 203 DPI (8 dots = 1 mm)
 */

import JsBarcode from 'jsbarcode';
import { BarcodeLabelSettings } from './barcodeSettings';
import { LabelPrintItem } from '@/components/ui/PrintBarcodeLabel';
import { formatRupiah } from './utils';

export interface TsplPrintOptions {
  density?: number; // 1 - 15 (Default: 8)
  speed?: number;   // 2 - 4 inch/sec (Default: 3)
  gapMm?: number;   // Celah antar stiker (Default: 2mm)
  sensorType?: 'gap' | 'continuous' | 'black_mark';
  printEngine?: 'hybrid_tspl' | 'graphic_hd' | 'tspl_text';
  bitmapPolarity?: 'inverted_rpp02n' | 'standard_tsc';
}

export interface BitmapPrintOptions {
  feedLines?: number;
}

/**
 * Truncate text with ellipsis if it exceeds maxWidth
 */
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

/**
 * Render a single barcode label onto a 203 DPI HTMLCanvasElement.
 * Uses exact TrueType vector typography matching the PC browser print output.
 */
export function renderSingleLabelCanvas(
  item: LabelPrintItem | null,
  settings: BarcodeLabelSettings,
  widthDots: number,
  heightDots: number
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = widthDots;
  canvas.height = heightDots;

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // Fill pure white background
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, widthDots, heightDots);

  if (!item) {
    return canvas;
  }

  const isMini = heightDots <= 144 || widthDots <= 264; // <= 18mm height or <= 33mm width
  const padX = isMini ? 16 : 16;
  const usableWidth = widthDots - padX * 2;

  const hasShop = Boolean(settings.showShopName && settings.shopName);
  const hasItem = Boolean(settings.showItemName && item.nama);
  const hasPrice = Boolean(settings.showPrice && item.harga_jual > 0);
  const hasBarcodeText = Boolean(settings.showBarcodeText && item.barcode);

  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';

  if (isMini) {
    // =========================================================================
    // MINI FORMAT (e.g. 33mm × 15mm = 264 × 120 dots)
    // Teks ringkas & kecil, barcode diperbesar (56 dots ~7mm) agar mudah di-scan
    // =========================================================================

    // 1. Nama Toko (Y: 8..20) - Ditambah margin atas agar tidak terpotong tepi atas stiker
    if (hasShop) {
      const rawShop = settings.shopName.toUpperCase();
      ctx.font = 'bold 12px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
      ctx.textAlign = 'center';
      const shopText = fitText(ctx, rawShop, usableWidth);
      ctx.fillText(shopText, widthDots / 2, 8);
    }

    // 2. Nama Barang & Varian (Y: 21..33) - Font 11.5px rapi di tengah
    if (hasItem) {
      const variant = [item.ukuran, item.warna].filter(Boolean).join('/');
      const rawName = `${item.nama}${variant ? ' (' + variant + ')' : ''}`;
      ctx.font = '600 11.5px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
      ctx.textAlign = 'center';
      const itemText = fitText(ctx, rawName, usableWidth);
      const itemY = hasShop ? 21 : 9;
      ctx.fillText(itemText, widthDots / 2, itemY);
    }

    // 3. Barcode 1D (Y: 35..87) - Tinggi 52 dots (~6.5mm), tajam & mudah di-scan
    const bcHeight = (hasShop && hasItem) ? 52 : 64;
    const bcY = (hasShop && hasItem) ? 35 : (hasShop || hasItem) ? 24 : 12;

    if (item.barcode) {
      const bcCanvas = document.createElement('canvas');
      const format = settings.barcodeFormat || 'CODE128';

      let rendered = false;
      try {
        JsBarcode(bcCanvas, item.barcode.trim(), {
          format,
          width: 1,
          height: bcHeight,
          displayValue: false,
          margin: 0,
          background: '#FFFFFF',
          lineColor: '#000000',
        });
        rendered = true;
      } catch {
        // Fallback to CODE128
        try {
          JsBarcode(bcCanvas, item.barcode.trim(), {
            format: 'CODE128',
            width: 1,
            height: bcHeight,
            displayValue: false,
            margin: 0,
            background: '#FFFFFF',
            lineColor: '#000000',
          });
          rendered = true;
        } catch {}
      }

      if (rendered && bcCanvas.width > 0) {
        if (bcCanvas.width > usableWidth) {
          ctx.drawImage(bcCanvas, padX, bcY, usableWidth, bcHeight);
        } else {
          const bcX = Math.round((widthDots - bcCanvas.width) / 2);
          ctx.drawImage(bcCanvas, bcX, bcY);
        }
      }
    }

    // 4. Baris Bawah: Kode Barcode & Harga Jual (Y: 97..111) - Margin bawah dirapatkan (~1mm dari tepi bawah)
    const bottomY = 97;
    const priceText = hasPrice ? ('Rp ' + item.harga_jual.toLocaleString('id-ID')) : '';

    if (hasBarcodeText && hasPrice) {
      // Kode Barcode di kiri
      ctx.font = 'bold 12.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(item.barcode, padX, bottomY);

      // Harga Jual di kanan
      ctx.font = 'bold 13px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(priceText, widthDots - padX, bottomY);
    } else if (hasBarcodeText) {
      ctx.font = 'bold 12.5px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(item.barcode, widthDots / 2, bottomY);
    } else if (hasPrice) {
      ctx.font = 'bold 13px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(priceText, widthDots / 2, bottomY);
    }

  } else {
    // =========================================================================
    // STANDARD FORMAT (e.g. 40x30mm = 320x240 dots, 50x30mm = 400x240 dots)
    // =========================================================================
    let curY = 12;

    if (hasShop) {
      const rawShop = settings.shopName.toUpperCase();
      ctx.font = 'bold 18px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(fitText(ctx, rawShop, usableWidth), widthDots / 2, curY);
      curY += 26;
    }

    if (hasItem) {
      const variant = [item.ukuran, item.warna].filter(Boolean).join('/');
      const rawName = `${item.nama}${variant ? ' (' + variant + ')' : ''}`;
      ctx.font = '600 16px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(fitText(ctx, rawName, usableWidth), widthDots / 2, curY);
      curY += 26;
    }

    const bcHeight = heightDots <= 200 ? 56 : 84;
    curY += 4;

    if (item.barcode) {
      const bcCanvas = document.createElement('canvas');
      const format = settings.barcodeFormat || 'CODE128';

      let rendered = false;
      try {
        JsBarcode(bcCanvas, item.barcode.trim(), {
          format,
          width: widthDots >= 400 ? 2 : 1.5,
          height: bcHeight,
          displayValue: false,
          margin: 0,
          background: '#FFFFFF',
          lineColor: '#000000',
        });
        rendered = true;
      } catch {
        try {
          JsBarcode(bcCanvas, item.barcode.trim(), {
            format: 'CODE128',
            width: widthDots >= 400 ? 2 : 1.5,
            height: bcHeight,
            displayValue: false,
            margin: 0,
            background: '#FFFFFF',
            lineColor: '#000000',
          });
          rendered = true;
        } catch {}
      }

      if (rendered && bcCanvas.width > 0) {
        if (bcCanvas.width > usableWidth) {
          ctx.drawImage(bcCanvas, padX, curY, usableWidth, bcHeight);
        } else {
          const bcX = Math.round((widthDots - bcCanvas.width) / 2);
          ctx.drawImage(bcCanvas, bcX, curY);
        }
      }
    }

    curY += bcHeight + 10;
    const priceText = hasPrice ? formatRupiah(item.harga_jual) : '';

    if (hasBarcodeText && hasPrice) {
      ctx.font = 'bold 17px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      ctx.textAlign = 'left';
      ctx.fillText(item.barcode, padX, curY);

      ctx.font = 'bold 19px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(priceText, widthDots - padX, curY);
    } else if (hasBarcodeText) {
      ctx.font = 'bold 18px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(item.barcode, widthDots / 2, curY);
    } else if (hasPrice) {
      ctx.font = 'bold 20px system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(priceText, widthDots / 2, curY);
    }
  }

  return canvas;
}

/**
 * Render a complete print row canvas (1 column or 2 columns side-by-side).
 * For 2-column roll stickers (e.g. 33x15mm 2 Line), handles physical printhead geometry:
 * Total printhead width: 576 dots (72mm on standard 80mm head).
 */
export function renderLabelRowCanvas(
  rowItems: (LabelPrintItem | null)[],
  settings: BarcodeLabelSettings
): HTMLCanvasElement {
  const widthMm = settings.widthMm || 40;
  const heightMm = settings.heightMm || 30;
  const columns = settings.columns === 2 ? 2 : 1;

  const labelWidthDots = Math.round(widthMm * 8);
  const labelHeightDots = Math.round(heightMm * 8);
  const isMini = heightMm <= 18 || widthMm <= 33;

  const canvas = document.createElement('canvas');

  // User calibration offsets
  const refX = Math.round((settings.offsetXMm || 0) * 8);
  const refY = Math.round((settings.offsetYMm || 0) * 8);
  const userSideMarginDots = Math.round((settings.sideMarginMm || 0) * 8);

  if (columns === 2) {
    // 2-Line / 2-Kolom Stiker Berdampingan (SIZE 68 mm = 544 dots)
    // Left sticker spans dots 8..272 (33mm = 264 dots)
    // Gap spans dots 272..278
    // Right sticker spans dots 278..542 (33mm = 264 dots) -> fits cleanly inside 68mm (544 dots)
    const hwBaseLeftDots = isMini ? 8 : 16;
    const hwBaseColStrideDots = isMini ? 270 : Math.round((widthMm + 2) * 8);
    const userColGapOffsetDots = (settings.columnGapMm !== undefined && settings.columnGapMm >= 1)
      ? Math.round((settings.columnGapMm - 2) * 8)
      : 0;

    const leftStartX = hwBaseLeftDots + userSideMarginDots + refX;
    const rightStartX = leftStartX + hwBaseColStrideDots + userColGapOffsetDots;

    // Match physical SIZE width in dots (e.g. 68mm = 544 dots = 68 bytes)
    const sideMarginMm = settings.sideMarginMm !== undefined && settings.sideMarginMm >= 0
      ? settings.sideMarginMm
      : 0;
    const columnGapMm = settings.columnGapMm ?? 2;
    const totalWidthMm = Math.round(sideMarginMm * 2 + widthMm * 2 + columnGapMm);
    const totalRowWidthDots = Math.max(totalWidthMm * 8, rightStartX + labelWidthDots);
    const paddedRowWidth = Math.ceil(totalRowWidthDots / 8) * 8;

    canvas.width = paddedRowWidth;
    canvas.height = labelHeightDots;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, paddedRowWidth, labelHeightDots);

      // Render Left Label (Col 1)
      const leftItem = rowItems[0] || null;
      if (leftItem) {
        const leftCanvas = renderSingleLabelCanvas(leftItem, settings, labelWidthDots, labelHeightDots);
        ctx.drawImage(leftCanvas, leftStartX, refY);
      }

      // Render Right Label (Col 2)
      const rightItem = rowItems[1] || null;
      if (rightItem) {
        const rightCanvas = renderSingleLabelCanvas(rightItem, settings, labelWidthDots, labelHeightDots);
        ctx.drawImage(rightCanvas, rightStartX, refY);
      }
    }
  } else {
    // 1-Line / 1-Kolom Stiker
    const totalWidthDots = Math.ceil((labelWidthDots + userSideMarginDots + refX) / 8) * 8;
    canvas.width = Math.max(totalWidthDots, Math.ceil(labelWidthDots / 8) * 8);
    canvas.height = labelHeightDots;

    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      const singleItem = rowItems[0] || null;
      if (singleItem) {
        const singleCanvas = renderSingleLabelCanvas(singleItem, settings, labelWidthDots, labelHeightDots);
        const startX = userSideMarginDots + refX;
        ctx.drawImage(singleCanvas, startX, refY);
      }
    }
  }

  return canvas;
}

/**
 * Convert HTMLCanvasElement into 1-bit monochrome TSPL BITMAP binary stream
 * Note: On RPP02N / Rongta / Xprinter TSPL BITMAP firmware:
 * 1 = White dot (unheated space)
 * 0 = Black dot (heated thermal element)
 * MSB (Bit 7) is leftmost pixel
 */
export function canvasToTsplBitmapBytes(
  canvas: HTMLCanvasElement,
  polarity: 'inverted_rpp02n' | 'standard_tsc' = 'inverted_rpp02n'
): {
  widthBytes: number;
  heightDots: number;
  data: Uint8Array;
} {
  const ctx = canvas.getContext('2d')!;
  const width = canvas.width;
  const height = canvas.height;
  const imgData = ctx.getImageData(0, 0, width, height);
  const pixels = imgData.data;

  const widthBytes = Math.ceil(width / 8);
  const data = new Uint8Array(widthBytes * height);
  const isInverted = polarity === 'inverted_rpp02n';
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

      // Luminance formula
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

  return { widthBytes, heightDots: height, data };
}

/**
 * Create a single TSPL BITMAP command for a row canvas
 * Syntax: BITMAP X,Y,width_bytes,height_dots,0,<binary_data>\r\n
 */
export function createTsplBitmapCommand(
  canvas: HTMLCanvasElement,
  xDots = 0,
  yDots = 0,
  polarity: 'inverted_rpp02n' | 'standard_tsc' = 'inverted_rpp02n'
): Uint8Array {
  const { widthBytes, heightDots, data } = canvasToTsplBitmapBytes(canvas, polarity);
  const headerStr = `BITMAP ${xDots},${yDots},${widthBytes},${heightDots},0,`;
  const headerBytes = new TextEncoder().encode(headerStr);
  const trailerBytes = new TextEncoder().encode('\r\n');

  const result = new Uint8Array(headerBytes.length + data.length + trailerBytes.length);
  result.set(headerBytes, 0);
  result.set(data, headerBytes.length);
  result.set(trailerBytes, headerBytes.length + data.length);
  return result;
}

/**
 * Build TSPL command stream using High-Definition Canvas Bitmap rendering.
 * Provides 100% visual parity with PC print output (crisp TrueType font, tall barcode, perfect spacing).
 */
export function buildTsplBitmapLabelCommands(
  items: LabelPrintItem[],
  settings: BarcodeLabelSettings,
  options: TsplPrintOptions = {}
): Uint8Array {
  const encoder = new TextEncoder();
  const widthMm = settings.widthMm || 40;
  const heightMm = settings.heightMm || 30;
  const columns = settings.columns === 2 ? 2 : 1;
  const columnGapMm = settings.columnGapMm ?? 2;
  const sideMarginMm = settings.sideMarginMm !== undefined && settings.sideMarginMm >= 0
    ? settings.sideMarginMm
    : (columns === 2 ? 3.5 : 0);

  const totalWidthMm = columns === 2
    ? Math.min(72, Math.round(sideMarginMm * 2 + widthMm * 2 + columnGapMm))
    : Math.round(sideMarginMm * 2 + widthMm);

  const density = options.density ?? 8;
  const speed = options.speed ?? 3;
  const gapMm = options.gapMm ?? settings.gapMm ?? 2;
  const sensorType = options.sensorType ?? (settings.paperMode === 'continuous_receipt' ? 'continuous' : 'gap');

  let scriptHeader = `SIZE ${totalWidthMm} mm, ${heightMm} mm\r\n`;
  if (sensorType === 'continuous') {
    scriptHeader += `GAP 0 mm, 0 mm\r\n`;
  } else if (sensorType === 'black_mark') {
    scriptHeader += `BLINE 2 mm, 0 mm\r\n`;
  } else {
    scriptHeader += `GAP ${gapMm} mm, 0 mm\r\n`;
  }
  const isMini = heightMm <= 20 || widthMm <= 35;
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

  // Flatten items according to qtyPrint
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

  // Group into pairs (2-Column) or single rows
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

  const chunks: Uint8Array[] = [headerBytes];

  for (const row of rows) {
    chunks.push(clsBytes);
    const rowCanvas = renderLabelRowCanvas(row, settings);
    const bitmapCommand = createTsplBitmapCommand(rowCanvas, 0, 0, options.bitmapPolarity || 'inverted_rpp02n');
    chunks.push(bitmapCommand);
    chunks.push(printBytes);
  }

  // Combine chunks
  const totalLength = chunks.reduce((acc, c) => acc + c.length, 0);
  const finalBuffer = new Uint8Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    finalBuffer.set(chunk, offset);
    offset += chunk.length;
  }

  return finalBuffer;
}

/**
 * Convert 2D RGBA pixel buffer into ESC/POS GS v 0 1-bit monochrome raster image
 */
export function convertImageDataToEscPosRaster(
  imageData: ImageData,
  options: BitmapPrintOptions = {}
): Uint8Array {
  const width = imageData.width;
  const height = imageData.height;
  const data = imageData.data;

  const widthBytes = Math.ceil(width / 8);
  const rasterDataSize = widthBytes * height;

  const xL = widthBytes & 0xff;
  const xH = (widthBytes >> 8) & 0xff;
  const yL = height & 0xff;
  const yH = (height >> 8) & 0xff;

  const header = new Uint8Array([
    0x1b, 0x40, // ESC @ (Initialize printer)
    0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH // GS v 0 0 xL xH yL yH
  ]);

  const rasterBody = new Uint8Array(rasterDataSize);
  const threshold = 180;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];

      const gray = a < 128 ? 255 : Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      const isBlack = gray < threshold;

      if (isBlack) {
        const byteIndex = y * widthBytes + Math.floor(x / 8);
        const bitOffset = 7 - (x % 8);
        rasterBody[byteIndex] |= (1 << bitOffset);
      }
    }
  }

  const feed = options.feedLines ?? 3;
  const footer = new Uint8Array([
    0x1b, 0x64, feed // ESC d n (Print and feed n lines)
  ]);

  const totalLength = header.length + rasterBody.length + footer.length;
  const combined = new Uint8Array(totalLength);
  combined.set(header, 0);
  combined.set(rasterBody, header.length);
  combined.set(footer, header.length + rasterBody.length);

  return combined;
}
