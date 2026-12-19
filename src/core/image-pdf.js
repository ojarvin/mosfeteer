/**
 * A PDF whose pages are pictures: where no program can print the pages as
 * vectors. The server makes it from PNGs (server/pdf-raster.js), and the app
 * on the Home Screen of an iPad from its own canvas (web/picture-pdf.js).
 */

const ascii = (text) => Uint8Array.from(text, (char) => char.charCodeAt(0));

/** The PDF, as bytes. Each page is `{ width, height, data, widthPt, heightPt }`:
 *  its pixels, their RGB rows compressed with zlib, and its size on paper. */
export function imagePdf(pages) {
  if (!pages.length) throw new Error('a PDF needs at least one page');
  // Objects 1 and 2 are the catalog and the page tree; each page then takes
  // three: the page, its content stream, and its image.
  const pageIds = pages.map((_, index) => 3 + index * 3);
  const objects = [
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    [`<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pages.length} >>`],
  ];
  pages.forEach(({ width, height, data, widthPt, heightPt }, index) => {
    const id = pageIds[index];
    const w = Number(widthPt.toFixed(3));
    const h = Number(heightPt.toFixed(3));
    const content = `q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q\n`;
    objects.push(
      [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /XObject << /Im0 ${id + 2} 0 R >> >> /Contents ${id + 1} 0 R >>`],
      [`<< /Length ${content.length} >>\nstream\n${content}\nendstream`],
      [`<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`, data, '\nendstream'],
    );
  });
  const parts = [];
  let length = 0;
  const add = (part) => {
    const bytes = typeof part === 'string' ? ascii(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };
  add('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  const offsets = objects.map((body, index) => {
    const offset = length;
    for (const part of [`${index + 1} 0 obj\n`, ...body, '\nendobj\n']) add(part);
    return offset;
  });
  const xref = length;
  add(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((value) => `${String(value).padStart(10, '0')} 00000 n \n`).join('')}`);
  add(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const pdf = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    pdf.set(part, at);
    at += part.length;
  }
  return pdf;
}
