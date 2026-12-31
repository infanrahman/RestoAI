import {
  db,
  getCurrentBranchId,
  resolveStoredBusinessDetails,
  type Customer,
  type Invoice,
  type ResolvedBusinessDetails,
} from './db';
import {
  extractInvoiceUuidFromXml,
  extractQrFromSignedXml,
  isValidKsaVat,
  resolveInvoiceZatcaSubtype,
  validateZatcaXmlMonetaryTotals,
} from './zatcaXml';
import { calculateZatcaMonetarySummary, formatSar, toHalala } from '../utils/financials';

export const ZATCA_GENESIS_PIH =
  'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';

export const ZATCA_NOTE_REASONS = [
  'Cancellation or suspension of the supplies after its occurrence either wholly or partially',
  'In case of essential change or amendment in the supply, which leads to the change of the VAT due',
  'Amendment of the supply value which is pre-agreed upon between the supplier and consumer',
  'In case of goods or services refund',
  'In case of change in Seller\'s or Buyer\'s information',
];

export interface DecodedTlvTag {
  tag: number;
  label: string;
  byteLength: number;
  displayValue: string;
  isBinary: boolean;
}

export interface PreFlightCheckItem {
  code: string;
  label: string;
  passed: boolean;
  severity: 'error' | 'warning';
  detail: string;
}

export interface PreFlightReport {
  passed: boolean;
  blockingErrors: string[];
  warnings: string[];
  checks: PreFlightCheckItem[];
}

export interface ChainNodeDiagnostic {
  invoiceId: string;
  invoiceNumber: string;
  type: string;
  subtype: 'standard' | 'simplified';
  icv: number;
  pih: string;
  hash: string;
  xmlPih?: string;
  status: string;
  createdAt: Date;
  issues: string[];
}

export interface ChainHealthReport {
  healthy: boolean;
  totalSigned: number;
  gaps: Array<{ expected: number; found: number }>;
  duplicateIcvs: number[];
  hashBreaks: Array<{ icv: number; invoiceNumber: string; expectedPih: string; actualPih: string }>;
  branchCounter: number;
  branchLastHash: string;
  tipIcv: number;
  tipHash: string;
  tipMismatch: boolean;
  nodes: ChainNodeDiagnostic[];
}

const bytesToBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
};

export const decodePhase2QrTlv = (qrBase64: string): DecodedTlvTag[] => {
  const clean = (qrBase64 || '').trim().replace(/^data:[^,]+,/, '').replace(/\s+/g, '');
  if (!clean) return [];

  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }

  const labels: Record<number, string> = {
    1: 'Seller Name',
    2: 'Seller VAT Registration No',
    3: 'Timestamp (UTC ISO-8601)',
    4: 'Invoice Total (incl. VAT)',
    5: 'VAT Total',
    6: 'SHA-256 Invoice XML Hash',
    7: 'ECDSA Signature of Hash',
    8: 'ECDSA Public Key',
    9: 'ZATCA CSID Cryptographic Stamp',
  };

  const decoder = new TextDecoder('utf-8');
  const results: DecodedTlvTag[] = [];
  let offset = 0;

  while (offset + 2 <= bytes.length) {
    const tag = bytes[offset];
    const len = bytes[offset + 1];
    if (offset + 2 + len > bytes.length) break;

    const valBytes = bytes.slice(offset + 2, offset + 2 + len);
    const isBinary = tag >= 6;
    const displayValue = isBinary ? bytesToBase64(valBytes) : decoder.decode(valBytes);

    results.push({
      tag,
      label: labels[tag] || `Tag ${tag}`,
      byteLength: len,
      displayValue,
      isBinary,
    });
    offset += 2 + len;
  }

  return results;
};

export const extractPihFromXml = (xml?: string): string | undefined => {
  if (!xml) return undefined;
  const m = xml.match(
    /<cac:AdditionalDocumentReference>\s*<cbc:ID[^>]*>\s*PIH\s*<\/cbc:ID>[\s\S]*?<cbc:EmbeddedDocumentBinaryObject[^>]*>\s*([^<\s]+)\s*<\/cbc:EmbeddedDocumentBinaryObject>/i
  );
  return m?.[1]?.trim();
};

export const extractIcvFromXml = (xml?: string): number | undefined => {
  if (!xml) return undefined;
  const m = xml.match(
    /<cac:AdditionalDocumentReference>\s*<cbc:ID[^>]*>\s*ICV\s*<\/cbc:ID>\s*<cbc:UUID[^>]*>\s*(\d+)\s*<\/cbc:UUID>/i
  );
  return m?.[1] ? parseInt(m[1], 10) : undefined;
};

export const runZatcaPreFlightCheck = (
  invoice: Partial<Invoice>,
  business: ResolvedBusinessDetails,
  customer?: Customer | null
): PreFlightReport => {
  const checks: PreFlightCheckItem[] = [];
  const subtype = resolveInvoiceZatcaSubtype(invoice);
  const sellerVat = (business.gstin || business.vatNo || '').trim();
  const sellerCr = (business.crNo || '').trim();
  const sellerBldg = String(business.buildingNumber || '').replace(/\D/g, '');
  const sellerZip = String(business.pincode || business.postalZone || '').replace(/\D/g, '');

  checks.push({
    code: 'BR-KSA-39',
    label: 'Seller 15-Digit VAT Number',
    passed: isValidKsaVat(sellerVat),
    severity: 'error',
    detail: isValidKsaVat(sellerVat)
      ? `Valid (${sellerVat})`
      : `Must be 15 digits starting and ending with 3 (got "${sellerVat || 'empty'}")`,
  });

  checks.push({
    code: 'BR-KSA-F-08',
    label: 'Seller CRN & National Address',
    passed: Boolean(sellerCr && sellerBldg.length === 4 && sellerZip.length === 5 && business.city && business.district),
    severity: sellerCr ? 'warning' : 'error',
    detail: sellerCr
      ? sellerBldg.length === 4 && sellerZip.length === 5 && business.city && business.district
        ? `CRN ${sellerCr}, Bldg ${sellerBldg}, ${business.city} ${sellerZip}`
        : 'Building (4d), Postal Code (5d), City, or District incomplete'
      : 'Seller Commercial Registration No (CRN) missing in Business Profile',
  });

  if (subtype === 'standard') {
    const buyerVat = (invoice.customerVatNumber || customer?.vatNumber || '').trim();
    const buyerBldg = String(invoice.customerBuildingNumber || customer?.buildingNumber || '').replace(/\D/g, '');
    const buyerZip = String(invoice.customerPostalCode || customer?.postalCode || '').replace(/\D/g, '');
    const buyerCity = (invoice.customerCity || customer?.city || '').trim();
    const buyerStreet = (invoice.customerStreetName || customer?.streetName || invoice.customerAddress || customer?.address || '').trim();

    checks.push({
      code: 'BR-KSA-40',
      label: 'Buyer 15-Digit VAT (B2B Standard 0100000)',
      passed: isValidKsaVat(buyerVat),
      severity: 'error',
      detail: isValidKsaVat(buyerVat)
        ? `Valid Buyer VAT (${buyerVat})`
        : `B2B Clearance requires valid 15-digit buyer VAT starting/ending with 3 (got "${buyerVat || 'empty'}")`,
    });

    const hasBuyerAddress = Boolean(buyerStreet && buyerCity && buyerBldg.length === 4 && buyerZip.length === 5);
    checks.push({
      code: 'BR-KSA-09',
      label: 'Buyer National Address (B2B)',
      passed: hasBuyerAddress,
      severity: 'warning',
      detail: hasBuyerAddress
        ? `${buyerStreet}, Bldg ${buyerBldg}, ${buyerCity} ${buyerZip}`
        : 'Recommended for B2B Clearance: Street, 4-digit Building No, City, and 5-digit Postal Code on Customer profile',
    });
  }

  const isNote = invoice.type === 'return' || invoice.type === 'debit_note';
  if (isNote) {
    const hasOrig = Boolean(invoice.originalInvoiceNumber?.trim());
    checks.push({
      code: 'BR-KSA-56',
      label: 'Original Invoice Reference (381/383)',
      passed: hasOrig,
      severity: 'error',
      detail: hasOrig
        ? `References ${invoice.originalInvoiceNumber}`
        : 'Credit/Debit Note must reference an Original Invoice Number',
    });

    const hasReason = Boolean((invoice.zatcaReason || invoice.notes)?.trim());
    checks.push({
      code: 'BR-KSA-17',
      label: 'Issuance Reason / InstructionNote',
      passed: hasReason,
      severity: 'error',
      detail: hasReason
        ? `Reason: ${(invoice.zatcaReason || invoice.notes)?.trim()}`
        : 'Credit/Debit Note requires a mandatory BR-KSA-17 InstructionNote reason',
    });
  }

  const items = Array.isArray(invoice.items) ? invoice.items : [];
  const hasLines = items.length > 0 && items.every((it) => Number(it.quantity) > 0 && Number(it.price) >= 0);
  checks.push({
    code: 'BR-KSA-ITEMS',
    label: 'Line Items & Positive Quantities',
    passed: hasLines,
    severity: 'error',
    detail: hasLines ? `${items.length} valid line(s)` : 'Invoice must have >= 1 item with positive quantity',
  });

  if (items.length > 0) {
    const summary = calculateZatcaMonetarySummary(invoice as Invoice);
    const calcGrand = toHalala(summary.documentTotals.taxInclusiveAmount);
    const storedGrand = toHalala(Number(invoice.grandTotal || 0));
    const mathDiff = Math.abs(calcGrand - storedGrand);
    checks.push({
      code: 'BR-CO-15',
      label: 'Halala Monetary Consistency',
      passed: mathDiff <= 1,
      severity: mathDiff <= 1 ? 'warning' : 'error',
      detail:
        mathDiff <= 1
          ? `TaxExcl ${formatSar(summary.documentTotals.taxExclusiveAmount)} + VAT ${formatSar(summary.documentTotals.taxAmount)} = ${formatSar(summary.documentTotals.taxInclusiveAmount)}`
          : `Stored Grand Total (${formatSar(Number(invoice.grandTotal || 0))}) differs from ZATCA engine (${formatSar(summary.documentTotals.taxInclusiveAmount)})`,
    });
  }

  if (invoice.zatcaXml) {
    const xmlCheck = validateZatcaXmlMonetaryTotals(invoice.zatcaXml);
    checks.push({
      code: 'XML-CO-15',
      label: 'Signed XML Monetary Totals',
      passed: xmlCheck.valid,
      severity: 'error',
      detail: xmlCheck.valid ? 'XML LegalMonetaryTotal matches BR-CO-13/15/16' : xmlCheck.errors.join('; '),
    });

    const xmlUuid = extractInvoiceUuidFromXml(invoice.zatcaXml);
    const uuidOk = Boolean(xmlUuid && (!invoice.zatcaUuid || xmlUuid === invoice.zatcaUuid));
    checks.push({
      code: 'UUID-SYNC',
      label: 'Persistent UUID Match',
      passed: uuidOk,
      severity: 'error',
      detail: uuidOk ? `UUID ${xmlUuid}` : `XML UUID (${xmlUuid || 'missing'}) != DB UUID (${invoice.zatcaUuid || 'missing'})`,
    });

    const qr = extractQrFromSignedXml(invoice.zatcaXml);
    checks.push({
      code: 'QR-TLV',
      label: 'Phase 2 QR Embedded',
      passed: Boolean(qr && qr.length > 20),
      severity: 'warning',
      detail: qr ? `TLV Base64 (${qr.length} chars)` : 'QR not embedded in XML',
    });
  }

  const blockingErrors = checks.filter((c) => !c.passed && c.severity === 'error').map((c) => `${c.code}: ${c.detail}`);
  const warnings = checks.filter((c) => !c.passed && c.severity === 'warning').map((c) => `${c.code}: ${c.detail}`);

  return {
    passed: blockingErrors.length === 0,
    blockingErrors,
    warnings,
    checks,
  };
};

export const diagnoseZatcaChain = async (branchId?: string): Promise<ChainHealthReport> => {
  const activeBranchId = branchId || getCurrentBranchId();
  const branch = await db.branches.get(activeBranchId);
  const allDocs = await db.invoices
    .where('branchId')
    .equals(activeBranchId)
    .filter((inv) => !inv.deletedAt && inv.type !== 'order' && (Boolean(inv.zatcaIcv) || Boolean(inv.zatcaXml)))
    .toArray();

  const sorted = [...allDocs].sort((a, b) => {
    const icvDiff = (a.zatcaIcv || 0) - (b.zatcaIcv || 0);
    if (icvDiff !== 0) return icvDiff;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });

  const gaps: ChainHealthReport['gaps'] = [];
  const hashBreaks: ChainHealthReport['hashBreaks'] = [];
  const icvCounts = new Map<number, number>();
  const nodes: ChainNodeDiagnostic[] = [];

  let prevExpectedIcv = 1;
  let prevHash = ZATCA_GENESIS_PIH;

  for (let i = 0; i < sorted.length; i++) {
    const doc = sorted[i];
    const icv = doc.zatcaIcv || 0;
    const issues: string[] = [];

    if (icv > 0) {
      icvCounts.set(icv, (icvCounts.get(icv) || 0) + 1);
      if (i === 0 && icv !== 1) {
        issues.push(`Chain starts at ICV ${icv} instead of 1`);
      } else if (i > 0 && icv > prevExpectedIcv) {
        gaps.push({ expected: prevExpectedIcv, found: icv });
        issues.push(`ICV gap: expected ${prevExpectedIcv}, got ${icv}`);
      } else if (i > 0 && icv < prevExpectedIcv) {
        issues.push(`Duplicate or out-of-order ICV ${icv}`);
      }
      prevExpectedIcv = icv + 1;
    } else {
      issues.push('Missing zatcaIcv counter');
    }

    const xmlPih = extractPihFromXml(doc.zatcaXml);
    const actualPih = doc.zatcaPih || xmlPih || '';
    if (i > 0 && prevHash && actualPih && actualPih !== prevHash) {
      hashBreaks.push({
        icv,
        invoiceNumber: doc.invoiceNumber,
        expectedPih: prevHash,
        actualPih,
      });
      issues.push('PIH does not match previous document hash');
    }
    if (doc.zatcaPih && xmlPih && doc.zatcaPih !== xmlPih) {
      issues.push('DB zatcaPih differs from XML <cbc:ID>PIH</cbc:ID>');
    }

    if (doc.zatcaHash) {
      prevHash = doc.zatcaHash;
    }

    nodes.push({
      invoiceId: doc.id,
      invoiceNumber: doc.invoiceNumber,
      type: doc.type || 'invoice',
      subtype: resolveInvoiceZatcaSubtype(doc),
      icv,
      pih: actualPih,
      hash: doc.zatcaHash || '',
      xmlPih,
      status: doc.zatcaStatus || 'PENDING',
      createdAt: new Date(doc.createdAt),
      issues,
    });
  }

  const duplicateIcvs = Array.from(icvCounts.entries())
    .filter(([, count]) => count > 1)
    .map(([icv]) => icv);

  const tipNode = nodes[nodes.length - 1];
  const tipIcv = tipNode?.icv || 0;
  const tipHash = tipNode?.hash || ZATCA_GENESIS_PIH;
  const branchCounter = branch?.invoiceCounter || 0;
  const branchLastHash = branch?.lastInvoiceHash || ZATCA_GENESIS_PIH;

  const tipMismatch =
    nodes.length > 0 && (branchCounter !== tipIcv || (Boolean(tipNode?.hash) && branchLastHash !== tipHash));

  const healthy =
    gaps.length === 0 &&
    duplicateIcvs.length === 0 &&
    hashBreaks.length === 0 &&
    !tipMismatch &&
    nodes.every((n) => n.issues.length === 0);

  return {
    healthy,
    totalSigned: nodes.length,
    gaps,
    duplicateIcvs,
    hashBreaks,
    branchCounter,
    branchLastHash,
    tipIcv,
    tipHash,
    tipMismatch,
    nodes,
  };
};

export const healBranchChainPointer = async (branchId?: string): Promise<{ icv: number; hash: string }> => {
  const activeBranchId = branchId || getCurrentBranchId();
  const report = await diagnoseZatcaChain(activeBranchId);
  if (report.nodes.length === 0) {
    await db.branches.update(activeBranchId, {
      invoiceCounter: 0,
      lastInvoiceHash: ZATCA_GENESIS_PIH,
      updatedAt: new Date(),
    });
    return { icv: 0, hash: ZATCA_GENESIS_PIH };
  }

  await db.branches.update(activeBranchId, {
    invoiceCounter: report.tipIcv,
    lastInvoiceHash: report.tipHash,
    updatedAt: new Date(),
  });
  return { icv: report.tipIcv, hash: report.tipHash };
};

// -----------------------------------------------------------------------------
// Pure-TypeScript PKZIP Archiver (CRC-32 + Stored UTF-8 Entries)
// -----------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

const crc32 = (data: Uint8Array): number => {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
};

interface ZipEntryInput {
  name: string;
  content: string;
}

const buildZipBlob = (entries: ZipEntryInput[]): Blob => {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const dataBytes = encoder.encode(entry.content);
    const crc = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // Store
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const blobParts: BlobPart[] = [...localParts, ...centralParts, eocd].map(
    (u8) => u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer
  );
  return new Blob(blobParts, { type: 'application/zip' });
};

export const exportZatcaArchiveZip = async (
  startDate: Date,
  endDate: Date,
  branchId?: string
): Promise<{ count: number; xmlCount: number; filename: string }> => {
  const activeBranchId = branchId || getCurrentBranchId();
  const biz = await resolveStoredBusinessDetails(null, activeBranchId);
  const chainReport = await diagnoseZatcaChain(activeBranchId);

  const docs = await db.invoices
    .where('branchId')
    .equals(activeBranchId)
    .filter((inv) => {
      if (inv.deletedAt || inv.type === 'order' || inv.status === 'cancelled' || inv.status === 'draft') return false;
      const d = new Date(inv.createdAt);
      return d >= startDate && d <= endDate;
    })
    .toArray();

  docs.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  const csvHeader = [
    'ICV',
    'DocumentNumber',
    'TypeCode',
    'Subtype',
    'IssueDate',
    'UUID',
    'SellerVAT',
    'CustomerName',
    'CustomerVAT',
    'OriginalInvoiceRef',
    'TaxExclusive',
    'TaxAmount',
    'GrandTotal',
    'ZatcaStatus',
    'InvoiceHash',
    'PIH',
  ].join(',');

  const entries: ZipEntryInput[] = [];
  const csvRows: string[] = [csvHeader];
  let xmlCount = 0;

  let totalSales = 0;
  let totalDebitNotes = 0;
  let totalCreditNotes = 0;
  let totalNetVat = 0;

  for (const inv of docs) {
    const typeCode = inv.type === 'return' ? '381' : inv.type === 'debit_note' ? '383' : '388';
    const subtype = resolveInvoiceZatcaSubtype(inv);
    const sign = inv.type === 'return' ? -1 : 1;

    if (inv.type === 'return') totalCreditNotes += Math.abs(inv.grandTotal || 0);
    else if (inv.type === 'debit_note') totalDebitNotes += Math.abs(inv.grandTotal || 0);
    else totalSales += Math.abs(inv.grandTotal || 0);

    totalNetVat += sign * Math.abs(inv.taxAmount || 0);

    const taxExcl = Math.max(0, (inv.subTotal || 0) - (inv.discountAmount || 0));
    csvRows.push(
      [
        String(inv.zatcaIcv || ''),
        `"${(inv.invoiceNumber || '').replace(/"/g, '""')}"`,
        typeCode,
        subtype === 'standard' ? 'B2B_0100000' : 'B2C_0211010',
        new Date(inv.createdAt).toISOString(),
        inv.zatcaUuid || '',
        biz.gstin || '',
        `"${(inv.customerName || '').replace(/"/g, '""')}"`,
        inv.customerVatNumber || '',
        inv.originalInvoiceNumber || '',
        taxExcl.toFixed(2),
        (inv.taxAmount || 0).toFixed(2),
        (inv.grandTotal || 0).toFixed(2),
        inv.zatcaStatus || 'NOT_SIGNED',
        inv.zatcaHash || '',
        inv.zatcaPih || '',
      ].join(',')
    );

    if (inv.zatcaXml) {
      xmlCount += 1;
      const safeNum = (inv.invoiceNumber || inv.id).replace(/[^a-zA-Z0-9_-]/g, '_');
      entries.push({
        name: `xml/${safeNum}_${inv.zatcaUuid || inv.id}.xml`,
        content: inv.zatcaXml,
      });
    }
  }

  entries.push({
    name: 'manifest.csv',
    content: csvRows.join('\n'),
  });

  entries.push({
    name: 'summary.json',
    content: JSON.stringify(
      {
        exportedAt: new Date().toISOString(),
        sellerName: biz.name,
        sellerVat: biz.gstin,
        sellerCrn: biz.crNo,
        period: { from: startDate.toISOString(), to: endDate.toISOString() },
        documentCount: docs.length,
        signedXmlCount: xmlCount,
        totals: {
          grossSales388: Number(totalSales.toFixed(2)),
          debitNotes383: Number(totalDebitNotes.toFixed(2)),
          creditNotes381: Number(totalCreditNotes.toFixed(2)),
          netOutputVat: Number(totalNetVat.toFixed(2)),
        },
        chainHealth: {
          healthy: chainReport.healthy,
          totalSignedInBranch: chainReport.totalSigned,
          gaps: chainReport.gaps,
          hashBreaks: chainReport.hashBreaks.length,
          tipIcv: chainReport.tipIcv,
        },
      },
      null,
      2
    ),
  });

  const zipBlob = buildZipBlob(entries);
  const fromStr = startDate.toISOString().slice(0, 10);
  const toStr = endDate.toISOString().slice(0, 10);
  const filename = `ZATCA_Audit_Archive_${fromStr}_to_${toStr}.zip`;

  const url = URL.createObjectURL(zipBlob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);

  return { count: docs.length, xmlCount, filename };
};
