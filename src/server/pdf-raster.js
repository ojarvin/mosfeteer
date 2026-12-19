/**
 * Fallback PDF export without a browser: one page holding the high-resolution
 * PNG rendering. Vector PDFs come from headless Chromium (browser.js); this
 * keeps PDF export working on machines without one. Uses only node:zlib.
 */

import { deflateSync, inflateSync } from 'node:zlib';
import { imagePdf } from '../core/image-pdf.js';

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
}

/** Decode an 8-bit RGB or RGBA, non-interlaced PNG into RGB composited over white. */
export function decodePngToRgb(png) {
  if (!Buffer.isBuffer(png) || !png.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error('not a PNG image');
  let offset = 8;
  let header = null;
  const data = [];
  while (offset < png.length) {
    const length = png.readUInt32BE(offset);
    const type = png.toString('latin1', offset + 4, offset + 8);
    const body = png.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      header = { width: body.readUInt32BE(0), height: body.readUInt32BE(4), bitDepth: body[8], colorType: body[9], interlace: body[12] };
    } else if (type === 'IDAT') {
      data.push(body);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (!header || header.bitDepth !== 8 || ![2, 6].includes(header.colorType) || header.interlace !== 0) {
    throw new Error('unsupported PNG format (expected 8-bit RGB/RGBA)');
  }
  const { width, height, colorType } = header;
  const channels = colorType === 6 ? 4 : 3;
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(data));
  const previous = Buffer.alloc(stride);
  const row = Buffer.alloc(stride);
  const rgb = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y += 1) {
    const start = y * (stride + 1);
    const filter = raw[start];
    for (let x = 0; x < stride; x += 1) {
      const value = raw[start + 1 + x];
      const left = x >= channels ? row[x - channels] : 0;
      const up = previous[x];
      const upLeft = x >= channels ? previous[x - channels] : 0;
      row[x] = (filter === 0 ? value
        : filter === 1 ? value + left
          : filter === 2 ? value + up
            : filter === 3 ? value + ((left + up) >> 1)
              : value + paeth(left, up, upLeft)) & 0xff;
    }
    for (let x = 0; x < width; x += 1) {
      const source = x * channels;
      const target = (y * width + x) * 3;
      const alpha = channels === 4 ? row[source + 3] / 255 : 1;
      for (let channel = 0; channel < 3; channel += 1) {
        rgb[target + channel] = Math.round(row[source + channel] * alpha + 255 * (1 - alpha));
      }
    }
    row.copy(previous);
  }
  return { width, height, rgb };
}

/** One page per PNG: a set of beats as one document when no browser can
 *  print them as vectors. `size` is each page's `{ widthPt, heightPt }`, or
 *  a list of them, one per page (a framed beat is a picture of its own size). */
export function pngsToPdf(pngs, size) {
  if (!pngs.length) throw new Error('a PDF needs at least one page');
  const sizes = Array.isArray(size) ? size : pngs.map(() => size);
  if (sizes.length !== pngs.length) throw new Error('each PDF page needs its size');
  return Buffer.from(imagePdf(pngs.map((png, index) => {
    const { width, height, rgb } = decodePngToRgb(png);
    return { width, height, data: deflateSync(rgb), ...sizes[index] };
  })));
}
