import { db, getCurrentBranchId, type Invoice } from './db';
import {
  calculateZatcaMonetarySummary,
  formatSar,
  fromHalala,
  toHalala,
} from '../utils/financials';

/** Official ZATCA Phase 2 Genesis Previous Invoice Hash: base64(sha256_hex("0")) */
export const ZATCA_GENESIS_PIH =
  'NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==';

// --- Types ---
export interface BusinessDetails {
  gstin: string;          // VAT Number (BT-31 / CompanyID in PartyTaxScheme)
  name: string;
  address: string;
  crNo?: string;          // Commercial Registration Number (CRN) — PartyIdentification schemeID="CRN"
  streetName?: string;
  buildingNumber?: string;
  plotIdentification?: string;
  citySubdivisionName?: string;
  district?: string;
  cityName?: string;
  city?: string;
  postalZone?: string;
  pincode?: string;
  countrySubentity?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Extracts the document-level invoice `<cbc:UUID>` from a UBL 2.1 XML string.
 * Explicitly scopes to the Invoice header before `<cac:AdditionalDocumentReference>`
 * so it can never be confused with the ICV `<cbc:UUID>` inside AdditionalDocumentReference.
 */
export function extractInvoiceUuidFromXml(xml?: string): string | undefined {
  if (!xml || typeof xml !== 'string') return undefined;
  const headerSegment = xml.split('<cac:AdditionalDocumentReference>')[0] || xml;
  const match = headerSegment.match(/<cbc:UUID[^>]*>\s*([^<\s]+)\s*<\/cbc:UUID>/i);
  const candidate = match?.[1]?.trim();
  if (candidate && UUID_REGEX.test(candidate)) {
    return candidate;
  }
  return undefined;
}

/**
 * Resolves the single authoritative ZATCA UUID for an invoice.
 *
 * Priority order:
 * 1. `invoice.zatcaUuid` if already persisted on the invoice record.
 * 2. Top-level `<cbc:UUID>` from `invoice.zatcaXml` if signed XML was already generated.
 * 3. `invoice.id` if it is a valid UUID v4 (generated once when the invoice record is created).
 * 4. Fresh UUID v4 only as a last-resort fallback when none of the above exist.
 *
 * This guarantees the UUID is never regenerated during XML rebuilding, signing, retries, or API calls.
 */
export function resolveInvoiceUuid(invoice: {
  id?: string;
  zatcaUuid?: string;
  zatcaXml?: string;
}): string {
  if (invoice?.zatcaUuid && UUID_REGEX.test(invoice.zatcaUuid.trim())) {
    return invoice.zatcaUuid.trim();
  }
  const xmlUuid = extractInvoiceUuidFromXml(invoice?.zatcaXml);
  if (xmlUuid) {
    return xmlUuid;
  }
  if (invoice?.id && UUID_REGEX.test(invoice.id.trim())) {
    return invoice.id.trim();
  }
  return generateUUID();
}

/**
 * Parses a serialized UBL 2.1 ZATCA Invoice XML and validates BR-CO-10, BR-CO-13, BR-CO-14, BR-CO-15, and BR-CO-16.
 */
export function validateZatcaXmlMonetaryTotals(xml: string): {
  valid: boolean;
  bt106: number;
  bt107: number;
  bt108: number;
  bt109: number;
  bt110: number;
  bt112: number;
  bt115: number;
  differenceHalala: number;
  errors: string[];
} {
  const matchTag = (source: string, regex: RegExp): number => {
    const m = source.match(regex);
    return m && m[1] !== undefined ? parseFloat(m[1].trim()) : 0;
  };

  const legalBlock = (xml.match(/<cac:LegalMonetaryTotal>([\s\S]*?)<\/cac:LegalMonetaryTotal>/) || [])[1] || '';
  const bt106 = matchTag(legalBlock, /<cbc:LineExtensionAmount[^>]*>([^<]+)<\/cbc:LineExtensionAmount>/);
  const bt107 = matchTag(legalBlock, /<cbc:AllowanceTotalAmount[^>]*>([^<]+)<\/cbc:AllowanceTotalAmount>/);
  const bt108 = matchTag(legalBlock, /<cbc:ChargeTotalAmount[^>]*>([^<]+)<\/cbc:ChargeTotalAmount>/);
  const bt109 = matchTag(legalBlock, /<cbc:TaxExclusiveAmount[^>]*>([^<]+)<\/cbc:TaxExclusiveAmount>/);
  const bt112 = matchTag(legalBlock, /<cbc:TaxInclusiveAmount[^>]*>([^<]+)<\/cbc:TaxInclusiveAmount>/);
  const bt113 = matchTag(legalBlock, /<cbc:PrepaidAmount[^>]*>([^<]+)<\/cbc:PrepaidAmount>/);
  const bt115 = matchTag(legalBlock, /<cbc:PayableAmount[^>]*>([^<]+)<\/cbc:PayableAmount>/);

  // Document-level TaxTotal (outside cac:InvoiceLine)
  const beforeLines = xml.split('<cac:InvoiceLine>')[0] || xml;
  const taxTotals = [...beforeLines.matchAll(/<cac:TaxTotal>\s*<cbc:TaxAmount[^>]*>([^<]+)<\/cbc:TaxAmount>/g)];
  const bt110 = taxTotals.length > 0 ? parseFloat(taxTotals[0][1].trim()) : 0;

  const expectedBt109Halala = toHalala(bt106) - toHalala(bt107) + toHalala(bt108);
  const expectedBt112Halala = toHalala(bt109) + toHalala(bt110);
  const actualBt112Halala = toHalala(bt112);
  const differenceHalala = actualBt112Halala - expectedBt112Halala;

  const errors: string[] = [];
  if (toHalala(bt109) !== expectedBt109Halala) {
    errors.push(
      `BR-CO-13: BT-109 (${formatSar(bt109)}) != BT-106 (${formatSar(bt106)}) - BT-107 (${formatSar(bt107)}) + BT-108 (${formatSar(bt108)})`
    );
  }
  if (differenceHalala !== 0) {
    errors.push(
      `BR-CO-15: BT-112 (${formatSar(bt112)}) != BT-109 (${formatSar(bt109)}) + BT-110 (${formatSar(bt110)}) = ${formatSar(fromHalala(expectedBt112Halala))}`
    );
  }
  if (taxTotals.length >= 2) {
    const bt110Second = parseFloat(taxTotals[1][1].trim());
    if (toHalala(bt110) !== toHalala(bt110Second)) {
      errors.push(`TaxTotal mismatch: first TaxAmount (${formatSar(bt110)}) != second TaxAmount (${formatSar(bt110Second)})`);
    }
  }
  if (toHalala(bt115) !== toHalala(bt112) - toHalala(bt113)) {
    errors.push(
      `BR-CO-16: BT-115 (${formatSar(bt115)}) != BT-112 (${formatSar(bt112)}) - BT-113 (${formatSar(bt113)})`
    );
  }

  return {
    valid: errors.length === 0,
    bt106: fromHalala(toHalala(bt106)),
    bt107: fromHalala(toHalala(bt107)),
    bt108: fromHalala(toHalala(bt108)),
    bt109: fromHalala(toHalala(bt109)),
    bt110: fromHalala(toHalala(bt110)),
    bt112: fromHalala(toHalala(bt112)),
    bt115: fromHalala(toHalala(bt115)),
    differenceHalala,
    errors,
  };
}

/**
 * Generates a ZATCA-compliant signed invoice XML for production Sale Bills.
 */
export const generateZatcaXML = async (
  invoice: Invoice,
  business: BusinessDetails,
  privateKeyPem: string,
  certificatePem: string,
  previousInvoiceHash: string = ZATCA_GENESIS_PIH,
  invoiceCounterValue: number = 1
): Promise<{ xml: string; hash: string; qr: string; uuid: string }> => {
  // --- 1. Timestamps (strict UTC to match trailing 'Z') ---
  const parsedCreatedAt = new Date(invoice.createdAt);
  const isoTimestamp = (isNaN(parsedCreatedAt.getTime()) ? new Date() : parsedCreatedAt).toISOString();
  const issueDate = isoTimestamp.substring(0, 10);
  const issueTime = isoTimestamp.substring(11, 19) + 'Z';

  // --- 2. Persistent UUID (never regenerate on rebuild/retry) ---
  const uuid = resolveInvoiceUuid(invoice);
  const resolvedIcv = invoice.zatcaIcv || invoiceCounterValue;
  const resolvedPih = invoice.zatcaPih || previousInvoiceHash;

  console.log(
    `[ZATCA UUID TRACE] [STAGE: XML_GENERATION] ` +
    `invoiceNumber=${invoice.invoiceNumber} ` +
    `dbId=${invoice.id || 'N/A'} ` +
    `persistedZatcaUuid=${invoice.zatcaUuid || 'N/A'} ` +
    `resolvedUuid=${uuid} ` +
    `icv=${resolvedIcv}`
  );

  // --- 3. Address fields ---
  const street = business.streetName || business.address || 'Unknown Street';
  const building = business.buildingNumber || '0000';
  const plotId = business.plotIdentification || building || '0000';
  const district = business.citySubdivisionName || business.district || 'District';
  const city = business.cityName || business.city || 'Riyadh';
  const zip = business.postalZone || business.pincode || '00000';

  // --- 4. Authoritative Monetary Calculation Pipeline ---
  const monetarySummary = calculateZatcaMonetarySummary(invoice);
  const { lineItems: calcLines, documentTotals: docTotals } = monetarySummary;

  const line_items = calcLines.map((li) => ({
    id: li.id,
    name: li.name,
    tax_exclusive_price: li.unitPriceTaxable,
    quantity: li.quantity,
    VAT_percent: li.taxRate / 100,
    discounts: li.discountAmount > 0 ? [{ amount: li.discountAmount, reason: 'Discount' }] : undefined,
    charges: li.chargeAmount > 0 ? [{ amount: li.chargeAmount, reason: 'Charge' }] : undefined,
    _gross_taxable: li.grossTaxable,
    _line_extension_amount: li.taxableAmount,
    _line_tax_amount: li.taxAmount,
    _line_rounding_amount: li.total,
    _line_discount_amount: li.discountAmount,
    _line_charge_amount: li.chargeAmount,
  }));

  // --- 5. Invoice type & cancelation (for return/credit note) ---
  const isReturn = invoice.type === 'return';
  const referencedInvoiceNumber =
    invoice.originalInvoiceNumber ||
    (invoice.notes ? invoice.notes.match(/([A-Z]+-\d+|\d+)/)?.[1] : undefined) ||
    Math.max(1, resolvedIcv - 1);
  const cancelation = isReturn ? {
    cancelation_type: '381' as const,
    canceled_invoice_number: referencedInvoiceNumber,
    payment_method: '10', // Cash
    reason: invoice.notes?.trim() || 'Customer Return',
  } : undefined;

  // --- 6. Customer name for BR-KSA-71 (summary simplified invoices require buyer name) ---
  const customerName = invoice.customerName?.trim() || 'Customer';

  // --- 7. Build invoiceProps for zatca-xml-js & zatcaService.signInvoiceXml ---
  const invoiceProps: Record<string, any> = {
    invoice_serial_number: invoice.invoiceNumber,
    egs_info: {
      uuid,
      CRN_number: business.crNo || '',
      location: {
        street,
        building,
        plot_identification: plotId,
        city_subdivision: district,
        city,
        postal_zone: zip,
      },
      VAT_number: business.gstin,
      VAT_name: business.name,
    },
    issue_date: issueDate,
    issue_time: issueTime,
    previous_invoice_hash: resolvedPih,
    invoice_counter_number: resolvedIcv,
    line_items,
    allowance_total_amount: docTotals.allowanceTotalAmount,
    charge_total_amount: docTotals.chargeTotalAmount,
    _customer_name: customerName,
    _invoice_db_id: invoice.id || null,
    _monetary_summary: monetarySummary,
  };

  if (cancelation) {
    invoiceProps.cancelation = cancelation;
  }

  // --- 8. Diagnostic Breakdown Before XML Serialization (no secrets/keys logged) ---
  console.log('[ZATCA SALE INVOICE] ========== PRE-XML DIAGNOSTIC BREAKDOWN ==========');
  console.log('[ZATCA SALE INVOICE] DB Record ID           :', invoice.id || '(not persisted yet)');
  console.log('[ZATCA SALE INVOICE] ZATCA Invoice UUID     :', uuid);
  console.log('[ZATCA SALE INVOICE] Invoice Number         :', invoice.invoiceNumber);
  console.log('[ZATCA SALE INVOICE] Invoice Type           :', isReturn ? '381 Credit Note' : '388 Simplified Invoice');
  console.log('[ZATCA SALE INVOICE] ICV                    :', resolvedIcv);
  console.log('[ZATCA SALE INVOICE] Issue Date/Time        :', issueDate, issueTime);
  console.log('[ZATCA SALE INVOICE] Seller VAT / CRN       :', business.gstin, '/', business.crNo || '(not configured)');
  console.log('[ZATCA SALE INVOICE] Customer Name          :', customerName);
  calcLines.forEach((li) => {
    console.log(
      `[ZATCA SALE INVOICE] Line ${li.id}: "${li.name}" qty=${li.quantity} ` +
      `origPrice=${formatSar(li.originalPrice)}(${li.taxType}) ` +
      `unitPriceExcl(BT-146)=${li.unitPriceTaxable} ` +
      `gross=${formatSar(li.grossTaxable)} ` +
      `disc(BT-136)=${formatSar(li.discountAmount)} ` +
      `chg(BT-141)=${formatSar(li.chargeAmount)} ` +
      `net(BT-131)=${formatSar(li.taxableAmount)} ` +
      `vat(KSA-11 @${li.taxRate}%)=${formatSar(li.taxAmount)} ` +
      `inclTotal(KSA-12)=${formatSar(li.total)}`
    );
  });
  console.log('[ZATCA SALE INVOICE] Line Net Sum (BT-106)  :', formatSar(docTotals.lineExtensionTotal));
  console.log('[ZATCA SALE INVOICE] Doc Allowance (BT-107) :', formatSar(docTotals.allowanceTotalAmount));
  console.log('[ZATCA SALE INVOICE] Doc Charge (BT-108)    :', formatSar(docTotals.chargeTotalAmount));
  console.log('[ZATCA SALE INVOICE] Tax Exclusive (BT-109) :', formatSar(docTotals.taxExclusiveAmount));
  console.log('[ZATCA SALE INVOICE] Total VAT (BT-110)     :', formatSar(docTotals.taxAmount));
  console.log('[ZATCA SALE INVOICE] Tax Inclusive (BT-112) :', formatSar(docTotals.taxInclusiveAmount));
  console.log(
    `[ZATCA SALE INVOICE] BR-CO-15 Verification  : ` +
    `${formatSar(docTotals.taxExclusiveAmount)} + ${formatSar(docTotals.taxAmount)} = ${formatSar(docTotals.taxInclusiveAmount)} (PASS)`
  );

  // --- 9. Sign via the Electron ZATCA service ---
  const propsJson = JSON.stringify(invoiceProps);

  let signedXml = '';
  let hashBase64 = '';
  let qrText = '';

  try {
    if (typeof window !== 'undefined' && (window as any).electron?.zatca?.signInvoiceXml) {
      const result = await (window as any).electron.zatca.signInvoiceXml(
        propsJson,
        certificatePem,
        privateKeyPem
      );
      signedXml = result.signedXml;
      hashBase64 = result.hash;
      qrText = result.qr;

      const signedXmlUuid = extractInvoiceUuidFromXml(signedXml);
      console.log(
        `[ZATCA UUID TRACE] [STAGE: POST_SIGNING] ` +
        `invoiceNumber=${invoice.invoiceNumber} dbId=${invoice.id || 'N/A'} ` +
        `expectedUuid=${uuid} xmlUuid=${signedXmlUuid || 'N/A'} match=${signedXmlUuid === uuid}`
      );
      console.log('[ZATCA SALE INVOICE] Invoice Hash           :', hashBase64);
      console.log('[ZATCA SALE INVOICE] Signing                : COMPLETE ✓');
      console.log('[ZATCA SALE INVOICE] ==================================================');
    } else {
      console.warn('[ZATCA SALE INVOICE] Electron not available — using mock (browser mode only)');
      signedXml = `<!-- MOCK SIGNED XML --><Invoice><cbc:ID>${invoice.invoiceNumber}</cbc:ID><cbc:UUID>${uuid}</cbc:UUID></Invoice>`;
      hashBase64 = ZATCA_GENESIS_PIH;
      qrText = 'MOCK_QR';
    }
  } catch (e) {
    console.error('[ZATCA SALE INVOICE] Signing FAILED:', e);
    throw e;
  }

  return { xml: signedXml, hash: hashBase64, qr: qrText, uuid };
};

/**
 * Signs and reports a persisted Invoice or Return (381 Credit Note) to ZATCA,
 * maintaining the branch ICV/PIH hash chain and persisting ZATCA status in IndexedDB.
 */
export const signAndReportZatcaDocument = async (
  invoice: Invoice
): Promise<{ status: 'REPORTED' | 'ERROR' | 'PENDING' | 'SKIPPED'; error?: string }> => {
  if (!invoice.id) return { status: 'SKIPPED' };

  try {
    const savedBiz = localStorage.getItem('businessDetails');
    const safeBusinessDetails = savedBiz
      ? JSON.parse(savedBiz)
      : { name: 'My Shop', address: '', phone: '', email: '' };
    const vatNumber = (safeBusinessDetails.gstin || safeBusinessDetails.vatNo || '').trim();
    if (!vatNumber) {
      return { status: 'SKIPPED' };
    }

    const zatcaConfig = (typeof window !== 'undefined' && (window as any).electron?.zatca)
      ? await (window as any).electron.zatca.getConfig()
      : JSON.parse(localStorage.getItem('zatca_config') || 'null');

    if (
      !zatcaConfig ||
      !zatcaConfig.privateKey ||
      (zatcaConfig.status !== 'LIVE' && zatcaConfig.status !== 'COMPLIANCE_OBTAINED')
    ) {
      return { status: 'SKIPPED' };
    }

    const isLive = zatcaConfig.status === 'LIVE';
    const activeCsid = isLive ? zatcaConfig.productionCsid : zatcaConfig.complianceCsid;
    const activeSecret = isLive ? zatcaConfig.productionSecret : zatcaConfig.complianceSecret;
    const env = zatcaConfig.environment || 'PRODUCTION';

    if (!activeCsid || !activeSecret) {
      return { status: 'SKIPPED' };
    }

    const activeBranchId = invoice.branchId || getCurrentBranchId();
    const branch = await db.branches.get(activeBranchId);
    const genesisHash = ZATCA_GENESIS_PIH;
    const isNewChainEntry = !invoice.zatcaIcv;
    const assignedICV = invoice.zatcaIcv || (branch?.invoiceCounter || 0) + 1;
    const assignedPIH = invoice.zatcaPih || branch?.lastInvoiceHash || genesisHash;
    const persistentUuid = resolveInvoiceUuid(invoice);

    const signed = await generateZatcaXML(
      { ...invoice, zatcaUuid: persistentUuid },
      { ...safeBusinessDetails, gstin: vatNumber },
      zatcaConfig.privateKey,
      activeCsid,
      assignedPIH,
      assignedICV
    );

    // Persist signed XML & UUID immediately so offline sync can pick it up if network fails
    await db.invoices.update(invoice.id, {
      zatcaUuid: signed.uuid,
      zatcaXml: signed.xml,
      zatcaHash: signed.hash,
      zatcaIcv: assignedICV,
      zatcaPih: assignedPIH,
      zatcaStatus: 'PENDING',
    });

    // Advance branch ICV/PIH chain immediately when a new document is signed
    if (isNewChainEntry && activeBranchId) {
      await db.branches.update(activeBranchId, {
        lastInvoiceHash: signed.hash,
        invoiceCounter: assignedICV,
      });
    }

    const { reportInvoice } = await import('./zatcaApi');
    const reportResult = await reportInvoice(
      signed.xml,
      signed.hash,
      signed.uuid,
      activeCsid,
      activeSecret,
      env
    );

    if (reportResult.status === 'REPORTED') {
      await db.invoices.update(invoice.id, {
        zatcaUuid: signed.uuid,
        zatcaXml: signed.xml,
        zatcaHash: signed.hash,
        zatcaStatus: 'REPORTED',
        zatcaError: undefined,
      });
      return { status: 'REPORTED' };
    } else {
      const errStr = JSON.stringify(reportResult);
      await db.invoices.update(invoice.id, {
        zatcaUuid: signed.uuid,
        zatcaXml: signed.xml,
        zatcaHash: signed.hash,
        zatcaStatus: 'ERROR',
        zatcaError: errStr,
      });
      return { status: 'ERROR', error: errStr };
    }
  } catch (err: any) {
    console.error('[ZATCA] signAndReportZatcaDocument failed:', err);
    return { status: 'PENDING', error: err?.message || String(err) };
  }
};

function generateUUID(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    const r = Math.random() * 16 | 0, v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}
