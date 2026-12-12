// Synthetic image and document files for the evaluation (seed list row IMG) and for the seed's own uploads.
// Everything is generated, so nothing copyrighted or personal is ever committed or uploaded.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// A 160x120 JPEG drawn for this project (sand, a blue river, a sun).
const JPEG = Buffer.from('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', 'base64');

const crcTable = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

/** A PNG with two colour bands, so each generated picture looks different. */
export function png([r, g, b], [r2, g2, b2] = [255, 255, 255], width = 240, height = 160) {
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    for (let x = 0; x < width; x += 1) {
      const top = y < height * 0.6;
      row.set(top ? [r, g, b] : [r2, g2, b2], 1 + x * 3);
    }
    rows.push(row);
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0); header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function jpeg() {
  return Buffer.from(JPEG);
}

/** A valid JPEG over 5 MB: the same picture with large comment (COM) segments after the header. */
export function bigJpeg(minBytes = 5 * 1024 * 1024 + 1024) {
  const parts = [JPEG.subarray(0, 2)];
  let size = JPEG.length;
  while (size < minBytes) {
    const data = Buffer.alloc(65_533, 0x20);
    const length = Buffer.alloc(2); length.writeUInt16BE(data.length + 2);
    parts.push(Buffer.from([0xff, 0xfe]), length, data);
    size += data.length + 4;
  }
  parts.push(JPEG.subarray(2));
  return Buffer.concat(parts);
}

export function pdf() {
  const text = 'Evaluation test document (not an image).';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 144] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    null,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  const stream = `BT /F1 12 Tf 20 70 Td (${text}) Tj ET`;
  objects[3] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
  let body = '%PDF-1.4\n';
  const offsets = [];
  objects.forEach((object, index) => { offsets.push(body.length); body += `${index + 1} 0 obj\n${object}\nendobj\n`; });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

export const PALETTE = [
  [[66, 135, 245], [240, 210, 150]], [[30, 120, 90], [250, 240, 200]], [[200, 90, 60], [60, 60, 90]],
  [[120, 80, 170], [220, 220, 240]], [[250, 180, 40], [20, 80, 140]], [[90, 160, 200], [200, 170, 110]],
];

/** Writes the IMG row's files: valid.jpg, valid.png, doc.pdf, big.jpg, image-1..6.png and airline-logo.png. */
export function writeTestFiles(directory) {
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, 'valid.jpg'), jpeg());
  writeFileSync(join(directory, 'valid.png'), png(...PALETTE[0]));
  writeFileSync(join(directory, 'doc.pdf'), pdf());
  writeFileSync(join(directory, 'big.jpg'), bigJpeg());
  PALETTE.forEach((colours, index) => writeFileSync(join(directory, `image-${index + 1}.png`), png(...colours)));
  writeFileSync(join(directory, 'airline-logo.png'), png([15, 60, 120], [240, 190, 40], 200, 200));
  return directory;
}
