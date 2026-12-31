import html2canvas from 'html2canvas';
import { db, resolveStoredBusinessDetails, type Invoice } from './db';
import { getInvoiceHTML, type BusinessDetails } from './invoiceGenerator';
import { ensureZatcaDocumentSigned, resolveInvoiceUuid } from './zatcaXml';

export interface PdfA3PageImage {
  jpegBytes: Uint8Array;
  widthPx: number;
  heightPx: number;
}

export interface BuildPdfA3Options {
  pages: PdfA3PageImage[];
  xmlContent: string;
  xmlFilename: string;
  title: string;
  author: string;
  documentUuid: string;
  createdAt?: Date;
}

/**
 * Generates a valid ICC v2.1 3-channel sRGB (`RGB ` -> `XYZ `) profile for PDF/A-3B `/OutputIntents`.
 */
export function buildMinimalSrgbIccProfile(): Uint8Array {
  const writeTagStr = (buf: Uint8Array, off: number, s: string) => {
    for (let i = 0; i < 4; i++) buf[off + i] = s.charCodeAt(i) & 0xff;
  };
  const makeXyzTag = (x: number, y: number, z: number): Uint8Array => {
    const b = new Uint8Array(20);
    const dv = new DataView(b.buffer);
    writeTagStr(b, 0, 'XYZ ');
    dv.setInt32(8, Math.round(x * 65536), false);
    dv.setInt32(12, Math.round(y * 65536), false);
    dv.setInt32(16, Math.round(z * 65536), false);
    return b;
  };
  const makeCurvGamma = (gamma: number): Uint8Array => {
    const b = new Uint8Array(14);
    const dv = new DataView(b.buffer);
    writeTagStr(b, 0, 'curv');
    dv.setUint32(8, 1, false);
    dv.setUint16(12, Math.round(gamma * 256), false);
    return b;
  };
  const makeDescTag = (ascii: string): Uint8Array => {
    const len = ascii.length + 1;
    const size = Math.ceil((12 + len + 70) / 4) * 4;
    const b = new Uint8Array(size);
    const dv = new DataView(b.buffer);
    writeTagStr(b, 0, 'desc');
    dv.setUint32(8, len, false);
    for (let i = 0; i < ascii.length; i++) b[12 + i] = ascii.charCodeAt(i) & 0x7f;
    return b;
  };
  const makeTextTag = (ascii: string): Uint8Array => {
    const size = Math.ceil((8 + ascii.length + 1) / 4) * 4;
    const b = new Uint8Array(size);
    writeTagStr(b, 0, 'text');
    for (let i = 0; i < ascii.length; i++) b[8 + i] = ascii.charCodeAt(i) & 0x7f;
    return b;
  };

  const trc = makeCurvGamma(2.2);
  const tags: Array<{ sig: string; data: Uint8Array }> = [
    { sig: 'desc', data: makeDescTag('sRGB IEC61966-2.1') },
    { sig: 'cprt', data: makeTextTag('Public Domain sRGB') },
    { sig: 'wtpt', data: makeXyzTag(0.9505, 1.0, 1.089) },
    { sig: 'rXYZ', data: makeXyzTag(0.4361, 0.2225, 0.0139) },
    { sig: 'gXYZ', data: makeXyzTag(0.3851, 0.7169, 0.0971) },
    { sig: 'bXYZ', data: makeXyzTag(0.1431, 0.0606, 0.7141) },
    { sig: 'rTRC', data: trc },
    { sig: 'gTRC', data: trc },
    { sig: 'bTRC', data: trc },
  ];

  const tagTableSize = 4 + tags.length * 12;
  let offset = 128 + tagTableSize;
  if (offset % 4 !== 0) offset += 4 - (offset % 4);

  const offsets: number[] = [];
  for (const t of tags) {
    offsets.push(offset);
    offset += t.data.length;
    if (offset % 4 !== 0) offset += 4 - (offset % 4);
  }

  const profile = new Uint8Array(offset);
  const dv = new DataView(profile.buffer);
  dv.setUint32(0, offset, false);
  writeTagStr(profile, 4, 'lcms');
  dv.setUint32(8, 0x02100000, false);
  writeTagStr(profile, 12, 'mntr');
  writeTagStr(profile, 16, 'RGB ');
  writeTagStr(profile, 20, 'XYZ ');
  dv.setUint16(24, 2026, false);
  dv.setUint16(26, 1, false);
  dv.setUint16(28, 1, false);
  writeTagStr(profile, 36, 'acsp');
  writeTagStr(profile, 40, 'APPL');
  // D50 PCS Illuminant
  dv.setInt32(68, Math.round(0.9642 * 65536), false);
  dv.setInt32(72, Math.round(1.0 * 65536), false);
  dv.setInt32(76, Math.round(0.8249 * 65536), false);

  dv.setUint32(128, tags.length, false);
  tags.forEach((t, idx) => {
    const recOff = 132 + idx * 12;
    writeTagStr(profile, recOff, t.sig);
    dv.setUint32(recOff + 4, offsets[idx], false);
    dv.setUint32(recOff + 8, t.data.length, false);
    profile.set(t.data, offsets[idx]);
  });

  return profile;
}

const escapeXml = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const escapePdfLiteral = (s: string) =>
  s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

const formatPdfDate = (d: Date): string => {
  const iso = d.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  const yyyy = iso.slice(0, 4);
  const mm = iso.slice(5, 7);
  const dd = iso.slice(8, 10);
  const hh = iso.slice(11, 13);
  const mi = iso.slice(14, 16);
  const ss = iso.slice(17, 19);
  return `D:${yyyy}${mm}${dd}${hh}${mi}${ss}Z`;
};

/**
 * Pure-TypeScript ISO 19005-3 PDF/A-3B binary serializer embedding a ZATCA UBL 2.1 XML attachment.
 * Contains:
 * - `%PDF-1.7` + 4 high-bit binary comment markers
 * - Uncompressed XMP `/Metadata` packet declaring `pdfaid:part=3` & `pdfaid:conformance=B`
 * - `/OutputIntents` with embedded ICC v2.1 3-channel sRGB profile
 * - `/EmbeddedFiles` NameTree + `/AF` Associated Files array on `/Catalog`
 * - `/Filespec` with `/AFRelationship /Alternative`, `/Subtype /text#2Fxml`, and UTF-8 XML `/EmbeddedFile`
 */
export function buildPdfA3Buffer(opts: BuildPdfA3Options): Uint8Array {
  const encoder = new TextEncoder();
  const created = opts.createdAt && !isNaN(opts.createdAt.getTime()) ? opts.createdAt : new Date();
  const isoDate = created.toISOString().replace(/\.\d{3}Z$/, 'Z');
  const pdfDate = formatPdfDate(created);
  const safeXmlName = opts.xmlFilename.replace(/[^A-Za-z0-9._-]/g, '_') || 'zatca_invoice.xml';
  const xmlBytes = encoder.encode(opts.xmlContent);
  const iccBytes = buildMinimalSrgbIccProfile();

  const xmpXml = `<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
  <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
    <rdf:Description rdf:about=""
      xmlns:pdfaid="http://www.aiim.org/pdfa/ns/id/"
      xmlns:dc="http://purl.org/dc/elements/1.1/"
      xmlns:xmp="http://ns.adobe.com/xap/1.0/"
      xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/"
      xmlns:pdf="http://ns.adobe.com/pdf/1.3/">
      <pdfaid:part>3</pdfaid:part>
      <pdfaid:conformance>B</pdfaid:conformance>
      <xmp:CreatorTool>Billing Pro ZATCA Phase 2 Engine</xmp:CreatorTool>
      <xmp:CreateDate>${isoDate}</xmp:CreateDate>
      <xmp:ModifyDate>${isoDate}</xmp:ModifyDate>
      <xmpMM:DocumentID>uuid:${escapeXml(opts.documentUuid)}</xmpMM:DocumentID>
      <xmpMM:InstanceID>uuid:${escapeXml(opts.documentUuid)}</xmpMM:InstanceID>
      <pdf:Producer>Billing Pro PDF/A-3B Serializer</pdf:Producer>
      <dc:format>application/pdf</dc:format>
      <dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(opts.title)}</rdf:li></rdf:Alt></dc:title>
      <dc:creator><rdf:Seq><rdf:li>${escapeXml(opts.author)}</rdf:li></rdf:Seq></dc:creator>
    </rdf:Description>
  </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;
  const xmpBytes = encoder.encode(xmpXml);

  // Object ID allocation:
  // 1: Catalog
  // 2: Pages
  // 3: XMP Metadata stream
  // 4: ICC Profile stream
  // 5: OutputIntent dictionary
  // 6: EmbeddedFile XML stream
  // 7: Filespec dictionary
  // 8: Info dictionary
  // Per page (idx 0..N-1):
  //   9 + idx*3     : Page object
  //   9 + idx*3 + 1 : Image XObject stream
  //   9 + idx*3 + 2 : Content stream
  const pageCount = Math.max(1, opts.pages.length);
  const totalObjects = 8 + pageCount * 3;
  const objects = new Map<number, Uint8Array[]>();

  const str = (s: string) => encoder.encode(s);

  const pageRefs: string[] = [];
  const A4_W = 595.28;
  const A4_H = 841.89;

  for (let i = 0; i < pageCount; i++) {
    const pageId = 9 + i * 3;
    const imgId = pageId + 1;
    const contentId = pageId + 2;
    pageRefs.push(`${pageId} 0 R`);

    const p = opts.pages[i];
    const aspect = p && p.widthPx > 0 ? p.heightPx / p.widthPx : A4_H / A4_W;
    let drawW = A4_W;
    let drawH = drawW * aspect;
    if (drawH > A4_H) {
      drawH = A4_H;
      drawW = drawH / aspect;
    }
    const offsetX = ((A4_W - drawW) / 2).toFixed(2);
    const offsetY = Math.max(0, A4_H - drawH).toFixed(2);

    const contentCmd = `q\n${drawW.toFixed(2)} 0 0 ${drawH.toFixed(2)} ${offsetX} ${offsetY} cm\n/Im0 Do\nQ\n`;
    const contentBytes = str(contentCmd);

    objects.set(pageId, [
      str(
        `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${A4_W} ${A4_H}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
      ),
    ]);

    const jpeg = p?.jpegBytes || new Uint8Array(0);
    const wPx = Math.max(1, Math.round(p?.widthPx || 1));
    const hPx = Math.max(1, Math.round(p?.heightPx || 1));
    objects.set(imgId, [
      str(
        `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${wPx} /Height ${hPx} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.length} >>\nstream\n`
      ),
      jpeg,
      str(`\nendstream\nendobj\n`),
    ]);

    objects.set(contentId, [
      str(`${contentId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`),
      contentBytes,
      str(`endstream\nendobj\n`),
    ]);
  }

  objects.set(1, [
    str(
      `1 0 obj\n<< /Type /Catalog /Pages 2 0 R /Metadata 3 0 R /OutputIntents [5 0 R] /Names << /EmbeddedFiles << /Names [(${escapePdfLiteral(
        safeXmlName
      )}) 7 0 R] >> >> /AF [7 0 R] /Lang (ar-SA) >>\nendobj\n`
    ),
  ]);

  objects.set(2, [
    str(`2 0 obj\n<< /Type /Pages /Kids [${pageRefs.join(' ')}] /Count ${pageCount} >>\nendobj\n`),
  ]);

  objects.set(3, [
    str(`3 0 obj\n<< /Type /Metadata /Subtype /XML /Length ${xmpBytes.length} >>\nstream\n`),
    xmpBytes,
    str(`\nendstream\nendobj\n`),
  ]);

  objects.set(4, [
    str(`4 0 obj\n<< /N 3 /Alternate /DeviceRGB /Length ${iccBytes.length} >>\nstream\n`),
    iccBytes,
    str(`\nendstream\nendobj\n`),
  ]);

  objects.set(5, [
    str(
      `5 0 obj\n<< /Type /OutputIntent /S /GTS_PDFA1 /OutputConditionIdentifier (sRGB IEC61966-2.1) /RegistryName (http://www.color.org) /Info (sRGB IEC61966-2.1) /DestOutputProfile 4 0 R >>\nendobj\n`
    ),
  ]);

  objects.set(6, [
    str(
      `6 0 obj\n<< /Type /EmbeddedFile /Subtype /text#2Fxml /Params << /Size ${xmlBytes.length} /CreationDate (${pdfDate}) /ModDate (${pdfDate}) >> /Length ${xmlBytes.length} >>\nstream\n`
    ),
    xmlBytes,
    str(`\nendstream\nendobj\n`),
  ]);

  objects.set(7, [
    str(
      `7 0 obj\n<< /Type /Filespec /F (${escapePdfLiteral(safeXmlName)}) /UF (${escapePdfLiteral(
        safeXmlName
      )}) /EF << /F 6 0 R /UF 6 0 R >> /Desc (ZATCA Phase 2 Signed UBL 2.1 XML Invoice) /AFRelationship /Alternative >>\nendobj\n`
    ),
  ]);

  objects.set(8, [
    str(
      `8 0 obj\n<< /Title (${escapePdfLiteral(opts.title)}) /Author (${escapePdfLiteral(
        opts.author
      )}) /Creator (Billing Pro ZATCA Phase 2 Engine) /Producer (Billing Pro PDF/A-3B Serializer) /CreationDate (${pdfDate}) /ModDate (${pdfDate}) >>\nendobj\n`
    ),
  ]);

  // Assemble PDF binary buffer with exact byte-offset xref table
  const header = new Uint8Array([
    0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, // %PDF-1.7\n
    0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a, // %\xE2\xE3\xCF\xD3\n
  ]);

  const chunks: Uint8Array[] = [header];
  let byteOffset = header.length;
  const offsets: number[] = new Array(totalObjects + 1).fill(0);

  for (let id = 1; id <= totalObjects; id++) {
    offsets[id] = byteOffset;
    const parts = objects.get(id) || [];
    for (const part of parts) {
      chunks.push(part);
      byteOffset += part.length;
    }
  }

  const xrefOffset = byteOffset;
  let xrefStr = `xref\n0 ${totalObjects + 1}\n0000000000 65535 f \n`;
  for (let id = 1; id <= totalObjects; id++) {
    xrefStr += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  }

  const idHex = opts.documentUuid.replace(/[^0-9a-fA-F]/g, '').padEnd(32, '0').slice(0, 32);
  const trailerStr =
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R /Info 8 0 R /ID [<${idHex}> <${idHex}>] >>\n` +
    `startxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(str(xrefStr), str(trailerStr));

  const totalLen = chunks.reduce((sum, c) => sum + c.length, 0);
  const finalPdf = new Uint8Array(totalLen);
  let pos = 0;
  for (const c of chunks) {
    finalPdf.set(c, pos);
    pos += c.length;
  }
  return finalPdf;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const bin = atob(base64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function renderInvoiceHtmlToJpegPages(html: string): Promise<PdfA3PageImage[]> {
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.left = '-10000px';
  iframe.style.top = '0';
  iframe.style.width = '794px';
  iframe.style.height = '1123px';
  iframe.style.border = '0';
  iframe.style.background = '#ffffff';
  document.body.appendChild(iframe);

  try {
    const doc = iframe.contentDocument;
    if (!doc) throw new Error('Unable to initialize offscreen PDF/A-3 renderer');
    doc.open();
    doc.write(html);
    doc.close();

    // Wait briefly for inline QR/Logo data URLs to decode
    await new Promise((r) => setTimeout(r, 150));

    const targetEl = doc.body;
    const fullCanvas = await html2canvas(targetEl, {
      scale: 2,
      backgroundColor: '#ffffff',
      useCORS: true,
      logging: false,
      width: 794,
      windowWidth: 794,
    });

    const pageSliceHeightPx = Math.floor(fullCanvas.width * (841.89 / 595.28));
    const pages: PdfA3PageImage[] = [];

    for (let y = 0; y < fullCanvas.height; y += pageSliceHeightPx) {
      const sliceH = Math.min(pageSliceHeightPx, fullCanvas.height - y);
      const pageCanvas = document.createElement('canvas');
      pageCanvas.width = fullCanvas.width;
      pageCanvas.height = sliceH;
      const ctx = pageCanvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, pageCanvas.width, pageCanvas.height);
        ctx.drawImage(fullCanvas, 0, y, fullCanvas.width, sliceH, 0, 0, fullCanvas.width, sliceH);
      }
      const jpegUrl = pageCanvas.toDataURL('image/jpeg', 0.92);
      pages.push({
        jpegBytes: dataUrlToUint8Array(jpegUrl),
        widthPx: pageCanvas.width,
        heightPx: pageCanvas.height,
      });
    }

    return pages;
  } finally {
    document.body.removeChild(iframe);
  }
}

/**
 * Generates and downloads a ZATCA Phase 2 compliant PDF/A-3B document
 * with the cleared/signed UBL 2.1 XML embedded as an Associated File (`/AF`).
 */
export async function exportZatcaPdfA3(
  invoiceInput: Invoice,
  businessRaw?: BusinessDetails | null
): Promise<{ success: boolean; filename?: string; error?: string }> {
  try {
    let freshInvoice = (invoiceInput.id ? await db.invoices.get(invoiceInput.id) : null) || invoiceInput;

    // Ensure document has signed ZATCA UBL 2.1 XML before exporting PDF/A-3
    if (!freshInvoice.zatcaXml && freshInvoice.id) {
      const signed = await ensureZatcaDocumentSigned(freshInvoice);
      if (signed.ok) {
        freshInvoice = (await db.invoices.get(freshInvoice.id)) || {
          ...freshInvoice,
          zatcaXml: signed.xml,
          zatcaUuid: signed.uuid,
          zatcaHash: signed.hash,
          zatcaIcv: signed.icv,
        };
      }
    }

    if (!freshInvoice.zatcaXml) {
      return {
        success: false,
        error: 'Signed ZATCA UBL 2.1 XML is not available for this document yet. Sign or submit the document first.',
      };
    }

    const business = (await resolveStoredBusinessDetails(
      (businessRaw ?? null) as Record<string, unknown> | null,
      freshInvoice.branchId
    )) as unknown as BusinessDetails;

    // Force bilingual A4 rendering for PDF/A-3 compliance
    const html = await getInvoiceHTML(freshInvoice, business, undefined, undefined, {
      printLanguage: 'bilingual',
      regular: { pageSize: 'a4', orientation: 'portrait' },
    });
    if (!html) {
      return { success: false, error: 'Failed to render A4 invoice layout for PDF/A-3.' };
    }

    const pages = await renderInvoiceHtmlToJpegPages(html);
    const safeDocNo = (freshInvoice.invoiceNumber || freshInvoice.id || 'INV').replace(/[^A-Za-z0-9_-]/g, '_');
    const docUuid = resolveInvoiceUuid(freshInvoice);

    const pdfBytes = buildPdfA3Buffer({
      pages,
      xmlContent: freshInvoice.zatcaXml,
      xmlFilename: `${safeDocNo}_ZATCA_UBL21.xml`,
      title: `ZATCA Tax Invoice ${freshInvoice.invoiceNumber}`,
      author: business.name || 'Taxpayer',
      documentUuid: docUuid,
      createdAt: new Date(freshInvoice.createdAt),
    });

    const filename = `${safeDocNo}_ZATCA_PDFA3.pdf`;
    if (window.electron?.saveReportFile) {
      const arrBuf = pdfBytes.buffer.slice(
        pdfBytes.byteOffset,
        pdfBytes.byteOffset + pdfBytes.byteLength
      ) as ArrayBuffer;
      const saved = await window.electron.saveReportFile({
        buffer: arrBuf,
        filename,
        filterName: 'ZATCA PDF/A-3 Invoice (Embedded XML)',
        extensions: ['pdf'],
      });
      if (saved?.canceled) {
        return { success: false, error: 'Export cancelled' };
      }
      if (saved?.success) {
        return { success: true, filename };
      }
    }

    const blobBuffer = pdfBytes.buffer.slice(
      pdfBytes.byteOffset,
      pdfBytes.byteOffset + pdfBytes.byteLength
    ) as ArrayBuffer;
    const blob = new Blob([blobBuffer], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);

    return { success: true, filename };
  } catch (err: unknown) {
    console.error('[ZATCA PDF/A-3] Export failed:', err);
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }
}
