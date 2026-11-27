/**
 * ESC/POS Raster Monochrome Bitmap Converter
 * Converts ImageData or Canvas into ESC/POS GS v 0 binary format
 * Suitable for continuous thermal sticker roll on mini portable printers (POS-58 / POS-80)
 */

export interface BitmapPrintOptions {
  feedLines?: number;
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

  // Each row must be padded to multiples of 8 bits (1 byte = 8 horizontal dots)
  const widthBytes = Math.ceil(width / 8);
  const rasterDataSize = widthBytes * height;

  // ESC/POS command: GS v 0 m xL xH yL yH d1...dk
  // Header: 8 bytes
  // m = 0 (Normal mode), xL = widthBytes % 256, xH = widthBytes / 256, yL = height % 256, yH = height / 256
  const xL = widthBytes & 0xff;
  const xH = (widthBytes >> 8) & 0xff;
  const yL = height & 0xff;
  const yH = (height >> 8) & 0xff;

  const header = new Uint8Array([
    0x1b, 0x40, // ESC @ (Initialize printer)
    0x1d, 0x76, 0x30, 0x00, xL, xH, yL, yH // GS v 0 0 xL xH yL yH
  ]);

  const rasterBody = new Uint8Array(rasterDataSize);

  // Luminance thresholding with Floyd-Steinberg dithering or simple threshold
  const threshold = 180;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const idx = (y * width + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const a = data[idx + 3];

      // Luminance formula
      const gray = a < 128 ? 255 : Math.round(0.299 * r + 0.587 * g + 0.114 * b);
      const isBlack = gray < threshold;

      if (isBlack) {
        const byteIndex = y * widthBytes + Math.floor(x / 8);
        const bitOffset = 7 - (x % 8);
        rasterBody[byteIndex] |= (1 << bitOffset);
      }
    }
  }

  // Footer: feed lines
  const feed = options.feedLines ?? 3;
  const footer = new Uint8Array([
    0x1b, 0x64, feed // ESC d n (Print and feed n lines)
  ]);

  // Combine header + body + footer
  const totalLength = header.length + rasterBody.length + footer.length;
  const combined = new Uint8Array(totalLength);
  combined.set(header, 0);
  combined.set(rasterBody, header.length);
  combined.set(footer, header.length + rasterBody.length);

  return combined;
}
